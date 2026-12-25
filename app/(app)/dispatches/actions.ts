"use server";

import { dateError, reversedDelivery } from "@/lib/dispatches/chronology";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  canMoveToApprovedOrBeyond,
  dispatchPayloadFromForm,
  requiresFreshFarmerSalePayment,
  validateDispatchPayload
} from "@/lib/dispatches/form-data";
import type {
  DeviceMovementInsert,
  DeviceUpdate,
  Dispatch,
  DispatchDeviceOption,
  DispatchInsert,
  DispatchUpdate
} from "@/lib/dispatches/types";
import { deriveLeadStatus } from "@/lib/farmer-leads/workflow";
import { isOnboardedDealerStatus } from "@/lib/dealers/options";
import { rollupInstitutionSaleOrderStatus } from "@/lib/institutions/sale-orders";
import { appSearchUrl, sendN8nEvent } from "@/lib/integrations/n8n";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { requireModuleWriteAccess } from "@/lib/users/server-permissions";
import {
  canConfirmPayment,
  canManageDispatch,
  hasAnyRole
} from "@/lib/users/permissions";

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

type FarmerSaleDispatchLead = {
  id: string;
  business_sector: string;
  lead_code: string;
  farmer_name: string;
  mobile_number: string;
  village: string;
  district: string;
  state: string;
  funnel_stage: string;
  lead_status: string;
  payment_confirmed: boolean;
  payment_confirmed_by_user_id: string | null;
  payment_confirmed_date: string | null;
  device_dispatched: boolean;
  linked_dispatch_id: string | null;
};

type PilotDispatchSource = {
  id: string;
  business_sector: string;
  pilot_code: string;
  pilot_name: string;
  pilot_type: string;
  pilot_status: string;
  farmer_lead_id: string;
  institution_id: string | null;
  dealer_id: string | null;
  farmer_name_snapshot: string;
  farmer_mobile_snapshot: string;
  village: string;
  district: string;
  state: string;
  product_model: string;
  device_id: string | null;
  dispatch_id: string | null;
};

type DealerDispatchSource = {
  id: string;
  business_sector: string;
  dealer_code: string;
  dealer_name: string;
  firm_name: string | null;
  contact_number: string;
  state: string;
  district: string;
  dealer_address: string | null;
  dealer_status: string;
};

type InstitutionDispatchPayer = {
  id: string;
  business_sector: string;
  organization_name: string;
  main_contact_number: string;
  primary_state: string;
  districts_covered: string | null;
};

type InstitutionSaleDispatchSource = {
  line: {
    id: string;
    order_id: string;
    institution_id: string;
    farmer_lead_id: string;
    product_model: string | null;
    allocation_status: string;
    dispatch_id: string | null;
    assigned_device_id: string | null;
  };
  order: {
    id: string;
    order_code: string;
    institution_id: string;
    business_sector: string;
    payment_status: string;
    payment_received_date: string | null;
    payment_confirmed_by_user_id: string | null;
    product_model: string | null;
  };
  institution: {
    id: string;
    organization_name: string;
  };
  lead: FarmerSaleDispatchLead & {
    linked_institution_id: string | null;
    product_recommended: string | null;
  };
};

type DealerDispatchPaymentState = Pick<
  Dispatch,
  "payment_confirmed" | "payment_confirmed_by_user_id" | "payment_confirmed_date"
>;

type DispatchedDestinationSnapshot = {
  holderId?: string | null;
  holderName?: string | null;
  locationText?: string | null;
};

function redirectWithQuery(
  path: string,
  values: Record<string, string>
): never {
  const url = new URL(path, "http://dispatches.internal");

  for (const [key, value] of Object.entries(values)) {
    url.searchParams.set(key, value);
  }

  redirect(`${url.pathname}${url.search}`);
}

function redirectWithError(path: string, message: string): never {
  redirectWithQuery(path, { error: message });
}

function dispatchWriteErrorMessage(error: { code?: string; message: string }) {
  if (
    error.code === "23505" &&
    /uq_dispatches_active_(device|pilot_destination)/.test(
      error.message
    )
  ) {
    return "Another active dispatch was created for this device or destination. Refresh the page and review the existing dispatch.";
  }

  return error.message;
}

function getDispatchRoute(formData: FormData) {
  const route = String(formData.get("dispatch_route") ?? "").trim();

  if (
    route === "Paid Farmer Sale" ||
    route === "Institution Funded Farmer Sale" ||
    route === "Free Pilot" ||
    route === "Dealer Dispatch" ||
    route === "Admin Manual Exception"
  ) {
    return route;
  }

  return "";
}

function routeFromPayloadFallback(
  route: string,
  payload: Pick<
    DispatchInsert | DispatchUpdate,
    | "dispatch_type"
    | "destination_dealer_id"
    | "institution_sale_order_line_id"
    | "linked_dealer_id"
  >
) {
  if (route) {
    return route;
  }

  if (payload.dispatch_type === "Farmer Sale Dispatch") {
    return "Paid Farmer Sale";
  }

  if (
    payload.dispatch_type === "Institution Dispatch" ||
    payload.institution_sale_order_line_id
  ) {
    return "Institution Funded Farmer Sale";
  }

  if (payload.dispatch_type === "Pilot Dispatch") {
    return "Free Pilot";
  }

  if (
    payload.dispatch_type === "Dealer Stock Dispatch" ||
    payload.destination_dealer_id ||
    payload.linked_dealer_id
  ) {
    return "Dealer Dispatch";
  }

  return "Admin Manual Exception";
}

function todayDate() {
  return new Date().toISOString().slice(0, 10);
}

function uniqueValues(values: string[]) {
  return Array.from(new Set(values));
}

function batchDeviceIdsFromForm(formData: FormData) {
  const deviceIds = formData
    .getAll("device_ids")
    .map((value) => String(value ?? "").trim())
    .filter(Boolean);

  if (uniqueValues(deviceIds).length !== deviceIds.length) {
    redirectWithError(
      "/dispatches/new",
      "A device was selected more than once. Clear selection and try again."
    );
  }

  return deviceIds;
}

function destinationToHolderType(destinationType: string | null | undefined) {
  if (destinationType === "Farmer") {
    return "Farmer";
  }

  if (destinationType === "Dealer") {
    return "Dealer";
  }

  if (destinationType === "Institution") {
    return "Institution";
  }

  if (destinationType === "Pilot") {
    return "Pilot";
  }

  if (destinationType === "Internal Transfer") {
    return "Customer Service Team";
  }

  return "Other";
}

function locationText(payload: Pick<
  DispatchInsert | DispatchUpdate,
  "destination_address" | "destination_state" | "destination_district"
>) {
  const locationParts = [
    payload.destination_district,
    payload.destination_state
  ].filter(Boolean);

  return payload.destination_address || locationParts.join(", ") || null;
}

function compactLocation(...parts: Array<string | null | undefined>) {
  return parts.filter(Boolean).join(", ") || null;
}

function advancedStatus(status: string | null | undefined) {
  return [
    "Approved for Dispatch",
    "Dispatched",
    "Delivered",
    "Installation Pending",
    "Installed"
  ].includes(status ?? "");
}

async function getCurrentProfile(supabase: SupabaseClient, errorPath: string) {
  return requireModuleWriteAccess(supabase, errorPath, "dispatches");
}

async function getDeviceForDispatch(
  supabase: SupabaseClient,
  deviceId: string,
  errorPath: string
) {
  const { data, error } = await supabase
    .from("devices")
    .select(
      [
        "id",
        "serial_number",
        "device_code",
        "product_model",
        "inventory_pool",
        "device_status",
        "current_holder_type",
        "current_holder_id",
        "current_holder_name_snapshot",
        "current_location_text",
        "current_state",
        "current_district"
      ].join(",")
    )
    .eq("id", deviceId)
    .is("deleted_at", null)
    .single();

  if (error || !data) {
    redirectWithError(errorPath, "Selected device was not found.");
  }

  return data as unknown as DispatchDeviceOption;
}

async function getDevicesForBatchDispatch({
  deviceIds,
  emptyMessage,
  errorPath,
  supabase
}: {
  deviceIds: string[];
  emptyMessage: string;
  errorPath: string;
  supabase: SupabaseClient;
}) {
  if (!deviceIds.length) {
    redirectWithError(errorPath, emptyMessage);
  }

  const { data, error } = await supabase
    .from("devices")
    .select(
      [
        "id",
        "serial_number",
        "device_code",
        "product_model",
        "inventory_pool",
        "device_status",
        "current_holder_type",
        "current_holder_id",
        "current_holder_name_snapshot",
        "current_location_text",
        "current_state",
        "current_district"
      ].join(",")
    )
    .in("id", deviceIds)
    .is("deleted_at", null);

  if (error) {
    redirectWithError(errorPath, error.message);
  }

  const devices = (data ?? []) as unknown as DispatchDeviceOption[];
  const foundIds = new Set(devices.map((device) => device.id));
  const missingIds = deviceIds.filter((deviceId) => !foundIds.has(deviceId));

  if (missingIds.length) {
    redirectWithError(
      errorPath,
      "One or more selected devices were not found. Refresh and try again."
    );
  }

  return deviceIds.map((deviceId) => {
    const device = devices.find((item) => item.id === deviceId);

    if (!device) {
      redirectWithError(
        errorPath,
        "One or more selected devices were not found. Refresh and try again."
      );
    }

    return device;
  });
}

async function ensureNoOpenDispatchForDevices({
  deviceIds,
  existingDispatchId,
  errorPath,
  supabase
}: {
  deviceIds: string[];
  existingDispatchId?: string;
  errorPath: string;
  supabase: SupabaseClient;
}) {
  let query = supabase
    .from("dispatches")
    .select("id, dispatch_code, device_id")
    .in("device_id", deviceIds)
    .is("deleted_at", null)
    .neq("dispatch_status", "Cancelled");

  if (existingDispatchId) {
    query = query.neq("id", existingDispatchId);
  }

  const { data, error } = await query.limit(1);

  if (error) {
    redirectWithError(errorPath, error.message);
  }

  if (data?.length) {
    redirectWithError(
      errorPath,
      `Device already has an active dispatch (${data[0].dispatch_code}).`
    );
  }
}

const warehouseDispatchDeviceStatuses = ["In Warehouse", "Reserved"] as const;
const movedDispatchStatuses = [
  "Dispatched",
  "Delivered",
  "Installation Pending",
  "Installed"
] as const;

function hasMovedDeviceFromWarehouse(status: string | null | undefined) {
  return (movedDispatchStatuses as readonly string[]).includes(status ?? "");
}

function deviceStatusForMovedDispatch(
  dispatchStatus: string | null | undefined,
  destinationType: string | null | undefined
) {
  if (dispatchStatus === "Installed") {
    return destinationType === "Pilot"
      ? "Installed for Pilot"
      : "Installed at Farmer Site";
  }

  if (
    dispatchStatus === "Delivered" ||
    dispatchStatus === "Installation Pending"
  ) {
    if (destinationType === "Dealer") {
      return "With Dealer";
    }

    if (destinationType === "Farmer") {
      return "With Farmer";
    }
  }

  return "Dispatched";
}

function validateOutboundDispatchDeviceEligibility({
  device,
  errorPath,
  route
}: {
  device: DispatchDeviceOption;
  errorPath: string;
  route: string;
}) {
  validateDevicePoolForRoute({ device, errorPath, route });

  if (
    !warehouseDispatchDeviceStatuses.includes(
      device.device_status as (typeof warehouseDispatchDeviceStatuses)[number]
    )
  ) {
    redirectWithError(
      errorPath,
      "Selected device must be in warehouse or reserved stock before dispatch."
    );
  }

  if (device.current_holder_type !== "Warehouse") {
    redirectWithError(
      errorPath,
      "Selected device must still be held in warehouse stock before dispatch."
    );
  }
}

async function ensureNoOpenDispatchForFarmerLead({
  supabase,
  farmerLeadId,
  errorPath,
  existingDispatchId
}: {
  supabase: SupabaseClient;
  farmerLeadId: string;
  errorPath: string;
  existingDispatchId?: string;
}) {
  let query = supabase
    .from("dispatches")
    .select("id, dispatch_code")
    .is("deleted_at", null)
    .neq("dispatch_status", "Cancelled")
    .or(
      `linked_farmer_lead_id.eq.${farmerLeadId},destination_farmer_lead_id.eq.${farmerLeadId}`
    );

  if (existingDispatchId) {
    query = query.neq("id", existingDispatchId);
  }

  const { data, error } = await query.limit(1);

  if (error) {
    redirectWithError(errorPath, error.message);
  }

  if (data?.length) {
    redirectWithError(
      errorPath,
      `Dispatch already requested for this farmer lead (${data[0].dispatch_code}).`
    );
  }
}

async function ensureNoOpenDispatchForPilot({
  supabase,
  pilotId,
  errorPath,
  existingDispatchId
}: {
  supabase: SupabaseClient;
  pilotId: string;
  errorPath: string;
  existingDispatchId?: string;
}) {
  let query = supabase
    .from("dispatches")
    .select("id, dispatch_code")
    .is("deleted_at", null)
    .neq("dispatch_status", "Cancelled")
    .or(`linked_pilot_id.eq.${pilotId},destination_pilot_id.eq.${pilotId}`);

  if (existingDispatchId) {
    query = query.neq("id", existingDispatchId);
  }

  const { data, error } = await query.limit(1);

  if (error) {
    redirectWithError(errorPath, error.message);
  }

  if (data?.length) {
    redirectWithError(
      errorPath,
      `Pilot dispatch already requested (${data[0].dispatch_code}).`
    );
  }
}

async function getFarmerSaleLeadForDispatch(
  supabase: SupabaseClient,
  leadId: string | null | undefined,
  errorPath: string
) {
  if (!leadId) {
    redirectWithError(
      errorPath,
      "Select a paid farmer lead before creating a Farmer Sale Dispatch."
    );
  }

  const { data, error } = await supabase
    .from("farmer_leads")
    .select(
      [
        "id",
        "business_sector",
        "lead_code",
        "farmer_name",
        "mobile_number",
        "village",
        "district",
        "state",
        "funnel_stage",
        "lead_status",
        "payment_confirmed",
        "payment_confirmed_by_user_id",
        "payment_confirmed_date",
        "device_dispatched",
        "linked_dispatch_id"
      ].join(",")
    )
    .eq("id", leadId)
    .is("deleted_at", null)
    .single();

  if (error || !data) {
    redirectWithError(errorPath, "Selected farmer lead was not found.");
  }

  const lead = data as unknown as FarmerSaleDispatchLead;

  if (!lead.payment_confirmed) {
    redirectWithError(
      errorPath,
      "Farmer Sale Dispatch can be created only after payment is confirmed."
    );
  }

  return lead;
}

async function hasPriorFarmerSaleDispatch(
  supabase: SupabaseClient,
  farmerLeadId: string
) {
  const { data, error } = await supabase
    .from("dispatches")
    .select("id")
    .eq("dispatch_type", "Farmer Sale Dispatch")
    .eq("destination_farmer_lead_id", farmerLeadId)
    .neq("dispatch_status", "Cancelled")
    .limit(1);

  if (error) {
    redirectWithError("/dispatches/new", error.message);
  }

  return Boolean(data?.length);
}

function applyFarmerSaleLeadSnapshot(
  payload: DispatchInsert | DispatchUpdate,
  lead: FarmerSaleDispatchLead
) {
  payload.dispatch_type = "Farmer Sale Dispatch";
  payload.destination_type = "Farmer";
  payload.destination_farmer_lead_id = lead.id;
  payload.linked_farmer_lead_id = lead.id;
  payload.destination_name_snapshot = lead.farmer_name;
  payload.destination_contact_snapshot = lead.mobile_number;
  payload.destination_address = lead.village;
  payload.destination_state = lead.state;
  payload.destination_district = lead.district;
  payload.business_sector = lead.business_sector;
  payload.payment_confirmed = true;
  payload.payment_confirmed_by_user_id = lead.payment_confirmed_by_user_id;
  payload.payment_confirmed_date = lead.payment_confirmed_date;
}

async function getPilotForDispatch(
  supabase: SupabaseClient,
  pilotId: string | null | undefined,
  errorPath: string
) {
  if (!pilotId) {
    redirectWithError(errorPath, "Select a pilot before creating a Pilot Dispatch.");
  }

  const { data, error } = await supabase
    .from("pilots")
    .select(
      [
        "id",
        "business_sector",
        "pilot_code",
        "pilot_name",
        "pilot_type",
        "pilot_status",
        "farmer_lead_id",
        "institution_id",
        "dealer_id",
        "farmer_name_snapshot",
        "farmer_mobile_snapshot",
        "village",
        "district",
        "state",
        "product_model",
        "device_id",
        "dispatch_id"
      ].join(",")
    )
    .eq("id", pilotId)
    .is("deleted_at", null)
    .single();

  if (error || !data) {
    redirectWithError(errorPath, "Selected pilot was not found.");
  }

  const pilot = data as unknown as PilotDispatchSource;

  if (
    [
      "Cancelled",
      "Closed - Successful",
      "Closed - Failed",
      "Closed - Inconclusive"
    ].includes(pilot.pilot_status)
  ) {
    redirectWithError(errorPath, "Closed or cancelled pilots cannot be dispatched.");
  }

  return pilot;
}

async function getDealerForDispatch(
  supabase: SupabaseClient,
  dealerId: string | null | undefined,
  errorPath: string
) {
  if (!dealerId) {
    redirectWithError(errorPath, "Select a dealer before creating a Dealer Dispatch.");
  }

  const { data, error } = await supabase
    .from("dealers")
    .select(
      [
        "id",
        "business_sector",
        "dealer_code",
        "dealer_name",
        "firm_name",
        "contact_number",
        "state",
        "district",
        "dealer_address",
        "dealer_status"
      ].join(",")
    )
    .eq("id", dealerId)
    .is("deleted_at", null)
    .single();

  if (error || !data) {
    redirectWithError(errorPath, "Selected dealer was not found.");
  }

  const dealer = data as unknown as DealerDispatchSource;

  if (!isOnboardedDealerStatus(dealer.dealer_status)) {
    redirectWithError(
      errorPath,
      "Devices can be dispatched only to onboarded dealers with Active or Dormant status."
    );
  }

  return dealer;
}

async function getInstitutionPayerForDispatch(
  supabase: SupabaseClient,
  institutionId: string | null | undefined,
  errorPath: string
) {
  if (!institutionId) {
    redirectWithError(errorPath, "Institution payer is required for Institution Dispatch.");
  }

  const { data, error } = await supabase
    .from("institutions")
    .select(
      [
        "id",
        "business_sector",
        "organization_name",
        "main_contact_number",
        "primary_state",
        "districts_covered"
      ].join(",")
    )
    .eq("id", institutionId)
    .is("deleted_at", null)
    .single();

  if (error || !data) {
    redirectWithError(errorPath, "Selected institution payer was not found.");
  }

  return data as unknown as InstitutionDispatchPayer;
}

async function getOptionalInstitutionFarmerLeadForDispatch(
  supabase: SupabaseClient,
  leadId: string | null | undefined,
  institutionId: string,
  errorPath: string
) {
  if (!leadId) {
    return null;
  }

  const { data, error } = await supabase
    .from("farmer_leads")
    .select(
      [
        "id",
        "business_sector",
        "lead_code",
        "farmer_name",
        "mobile_number",
        "village",
        "district",
        "state",
        "funnel_stage",
        "lead_status",
        "payment_confirmed",
        "payment_confirmed_by_user_id",
        "payment_confirmed_date",
        "device_dispatched",
        "linked_dispatch_id",
        "linked_institution_id",
        "product_recommended"
      ].join(",")
    )
    .eq("id", leadId)
    .is("deleted_at", null)
    .single();

  if (error || !data) {
    redirectWithError(errorPath, "Selected farmer lead was not found.");
  }

  const lead = data as unknown as InstitutionSaleDispatchSource["lead"];

  if (lead.funnel_stage !== "Pilot Agreed") {
    redirectWithError(
      errorPath,
      "Institution-funded dispatch can use only Pilot Agreed farmer leads."
    );
  }

  if (lead.linked_institution_id && lead.linked_institution_id !== institutionId) {
    redirectWithError(
      errorPath,
      "This farmer lead is linked to a different institution."
    );
  }

  return lead;
}

async function getInstitutionSaleForDispatch(
  supabase: SupabaseClient,
  lineId: string | null | undefined,
  errorPath: string,
  existingDispatchId?: string
) {
  if (!lineId) {
    redirectWithError(
      errorPath,
      "Select an institution-funded farmer allocation before dispatch."
    );
  }

  const { data: line, error: lineError } = await supabase
    .from("institution_sale_order_lines")
    .select(
      "id, order_id, institution_id, farmer_lead_id, product_model, allocation_status, dispatch_id, assigned_device_id"
    )
    .eq("id", lineId)
    .is("deleted_at", null)
    .single();

  if (lineError || !line) {
    redirectWithError(errorPath, "Institution-funded farmer allocation was not found.");
  }

  if (
    line.dispatch_id &&
    (!existingDispatchId || line.dispatch_id !== existingDispatchId)
  ) {
    redirectWithError(
      errorPath,
      "This institution-funded farmer allocation already has a dispatch."
    );
  }

  const [{ data: order }, { data: institution }, { data: lead }] =
    await Promise.all([
      supabase
        .from("institution_sale_orders")
        .select(
          "id, order_code, institution_id, business_sector, payment_status, payment_received_date, payment_confirmed_by_user_id, product_model"
        )
        .eq("id", line.order_id)
        .eq("institution_id", line.institution_id)
        .is("deleted_at", null)
        .single(),
      supabase
        .from("institutions")
        .select("id, organization_name")
        .eq("id", line.institution_id)
        .is("deleted_at", null)
        .single(),
      supabase
        .from("farmer_leads")
        .select(
          [
            "id",
            "business_sector",
            "lead_code",
            "farmer_name",
            "mobile_number",
            "village",
            "district",
            "state",
            "funnel_stage",
            "lead_status",
            "payment_confirmed",
            "payment_confirmed_by_user_id",
            "payment_confirmed_date",
            "device_dispatched",
            "linked_dispatch_id",
            "linked_institution_id",
            "product_recommended"
          ].join(",")
        )
        .eq("id", line.farmer_lead_id)
        .is("deleted_at", null)
        .single()
    ]);

  if (!order || !institution || !lead) {
    redirectWithError(
      errorPath,
      "Institution order, institution, or farmer lead was not found."
    );
  }

  if (!["Confirmed", "Waived", "Not Required"].includes(order.payment_status)) {
    redirectWithError(
      errorPath,
      "Accounts must confirm the institution payment before dispatch."
    );
  }

  const typedLead = lead as unknown as InstitutionSaleDispatchSource["lead"];

  if (
    typedLead.linked_institution_id &&
    typedLead.linked_institution_id !== line.institution_id
  ) {
    redirectWithError(
      errorPath,
      "This farmer lead is linked to a different institution."
    );
  }

  return {
    line,
    order,
    institution,
    lead: typedLead
  } as unknown as InstitutionSaleDispatchSource;
}

function applyPilotDispatchSnapshot(
  payload: DispatchInsert | DispatchUpdate,
  pilot: PilotDispatchSource
) {
  payload.dispatch_type = "Pilot Dispatch";
  payload.destination_type = "Pilot";
  payload.destination_pilot_id = pilot.id;
  payload.linked_pilot_id = pilot.id;
  payload.linked_farmer_lead_id = pilot.farmer_lead_id;
  payload.destination_name_snapshot = pilot.pilot_name;
  payload.destination_contact_snapshot = pilot.farmer_mobile_snapshot;
  payload.destination_address = pilot.village;
  payload.destination_state = pilot.state;
  payload.destination_district = pilot.district;
  payload.business_sector = pilot.business_sector;
  payload.payment_requirement_type = "Unpaid Pilot";
  payload.payment_confirmed = false;
  payload.payment_confirmed_by_user_id = null;
  payload.payment_confirmed_date = null;
}

function applyDealerDispatchSnapshot(
  payload: DispatchInsert | DispatchUpdate,
  dealer: DealerDispatchSource,
  paymentState?: DealerDispatchPaymentState
) {
  payload.dispatch_type = "Dealer Stock Dispatch";
  payload.destination_type = "Dealer";
  payload.destination_dealer_id = dealer.id;
  payload.linked_dealer_id = dealer.id;
  payload.destination_farmer_lead_id = null;
  payload.linked_farmer_lead_id = null;
  payload.destination_pilot_id = null;
  payload.linked_pilot_id = null;
  payload.destination_name_snapshot = dealer.firm_name || dealer.dealer_name;
  payload.destination_contact_snapshot = dealer.contact_number;
  payload.destination_address = dealer.dealer_address;
  payload.destination_state = dealer.state;
  payload.destination_district = dealer.district;
  payload.business_sector = dealer.business_sector;
  payload.payment_requirement_type = "Payment Required";
  payload.payment_confirmed = paymentState?.payment_confirmed ?? false;
  payload.payment_confirmed_by_user_id =
    paymentState?.payment_confirmed_by_user_id ?? null;
  payload.payment_confirmed_date = paymentState?.payment_confirmed_date ?? null;
}

function dealerPaymentStateForEdit({
  canEditPayment,
  existing,
  payload
}: {
  canEditPayment: boolean;
  existing: DealerDispatchPaymentState;
  payload: DispatchInsert | DispatchUpdate;
}): DealerDispatchPaymentState {
  if (!canEditPayment) {
    return existing;
  }

  return {
    payment_confirmed: Boolean(payload.payment_confirmed),
    payment_confirmed_by_user_id: payload.payment_confirmed
      ? existing.payment_confirmed_by_user_id
      : null,
    payment_confirmed_date: payload.payment_confirmed
      ? (payload.payment_confirmed_date ?? existing.payment_confirmed_date)
      : null
  };
}

function applyInstitutionPayerDispatchSnapshot(
  payload: DispatchInsert | DispatchUpdate,
  institution: InstitutionDispatchPayer,
  lead: InstitutionSaleDispatchSource["lead"] | null
) {
  payload.dispatch_type = "Institution Dispatch";
  payload.destination_institution_id = institution.id;
  payload.linked_institution_id = institution.id;
  payload.institution_sale_order_id = null;
  payload.institution_sale_order_line_id = null;
  payload.destination_dealer_id = null;
  payload.linked_dealer_id = null;
  payload.destination_pilot_id = null;
  payload.linked_pilot_id = null;
  payload.payment_requirement_type = "Payment Required";

  if (lead) {
    payload.destination_type = "Farmer";
    payload.destination_farmer_lead_id = lead.id;
    payload.linked_farmer_lead_id = lead.id;
    payload.destination_name_snapshot = lead.farmer_name;
    payload.destination_contact_snapshot = lead.mobile_number;
    payload.destination_address = lead.village;
    payload.destination_state = lead.state;
    payload.destination_district = lead.district;
    payload.business_sector = lead.business_sector || institution.business_sector;
    return;
  }

  payload.destination_type = "Institution";
  payload.destination_farmer_lead_id = null;
  payload.linked_farmer_lead_id = null;
  payload.destination_name_snapshot = institution.organization_name;
  payload.destination_contact_snapshot = institution.main_contact_number;
  payload.destination_address = null;
  payload.destination_state = institution.primary_state;
  payload.destination_district = institution.districts_covered;
  payload.business_sector = institution.business_sector;
}

function applyInstitutionSaleDispatchSnapshot(
  payload: DispatchInsert | DispatchUpdate,
  source: InstitutionSaleDispatchSource
) {
  payload.dispatch_type = "Institution Dispatch";
  payload.destination_type = "Farmer";
  payload.destination_farmer_lead_id = source.lead.id;
  payload.destination_institution_id = source.institution.id;
  payload.linked_farmer_lead_id = source.lead.id;
  payload.linked_institution_id = source.institution.id;
  payload.destination_dealer_id = null;
  payload.linked_dealer_id = null;
  payload.destination_pilot_id = null;
  payload.linked_pilot_id = null;
  payload.destination_name_snapshot = source.lead.farmer_name;
  payload.destination_contact_snapshot = source.lead.mobile_number;
  payload.destination_address = source.lead.village;
  payload.destination_state = source.lead.state;
  payload.destination_district = source.lead.district;
  payload.business_sector = source.order.business_sector;
  payload.product_model =
    source.line.product_model ??
    source.order.product_model ??
    source.lead.product_recommended ??
    payload.product_model;
  payload.payment_requirement_type = "Payment Required";
  payload.payment_confirmed = true;
  payload.payment_confirmed_by_user_id =
    source.order.payment_confirmed_by_user_id;
  payload.payment_confirmed_date = source.order.payment_received_date;
  payload.institution_sale_order_id = source.order.id;
  payload.institution_sale_order_line_id = source.line.id;
}

function isDealerDispatch(dispatch: Pick<Dispatch, "dispatch_type">) {
  return dispatch.dispatch_type === "Dealer Stock Dispatch";
}

function dealerPaymentBlockMessage() {
  return "Accounts must confirm dealer payment before this dispatch can be marked Dispatched.";
}

function textValue(formData: FormData, key: string) {
  const value = String(formData.get(key) ?? "").trim();
  return value || null;
}

function dispatchReturnPath(formData: FormData, fallback: string) {
  const value = textValue(formData, "return_path");

  return value && value.startsWith("/dispatches") && !value.startsWith("//")
    ? value
    : fallback;
}

function dealerGroupTargetStatus(formData: FormData) {
  const value = textValue(formData, "dispatch_status");

  if (value === "Dispatched" || value === "Delivered") {
    return value;
  }

  return null;
}

function canDealerGroupRowMoveToStatus(
  currentStatus: string | null | undefined,
  targetStatus: "Dispatched" | "Delivered"
) {
  if (
    ["Cancelled", "Installation Pending", "Installed"].includes(
      currentStatus ?? ""
    )
  ) {
    return false;
  }

  if (targetStatus === "Dispatched") {
    return !hasMovedDeviceFromWarehouse(currentStatus);
  }

  return ["Approved for Dispatch", "Dispatched"].includes(
    currentStatus ?? ""
  );
}

function validateDevicePoolForRoute({
  device,
  errorPath,
  route
}: {
  device: DispatchDeviceOption;
  errorPath: string;
  route: string;
}) {
  if (route === "Paid Farmer Sale" && device.inventory_pool !== "Fresh Sale") {
    redirectWithError(
      errorPath,
      "Paid farmer dispatches can use Fresh Sale devices only."
    );
  }

  if (
    route === "Institution Funded Farmer Sale" &&
    device.inventory_pool !== "Fresh Sale"
  ) {
    redirectWithError(
      errorPath,
      "Institution-funded farmer dispatches can use Fresh Sale devices only."
    );
  }

  if (route === "Free Pilot" && device.inventory_pool !== "Pilot Stock") {
    redirectWithError(
      errorPath,
      "Pilot dispatches can use Pilot Stock devices only."
    );
  }

  if (route === "Dealer Dispatch" && device.inventory_pool !== "Fresh Sale") {
    redirectWithError(
      errorPath,
      "Dealer Dispatches can use Fresh Sale devices only."
    );
  }
}

async function markFarmerSaleLeadDispatched({
  supabase,
  dispatchId,
  lead,
  errorPath
}: {
  supabase: SupabaseClient;
  dispatchId: string;
  lead: FarmerSaleDispatchLead;
  errorPath: string;
}) {
  const nextFunnelStage =
    lead.lead_status === "Lost" || lead.lead_status === "Parked"
      ? lead.funnel_stage
      : "Device Dispatched";
  const { error } = await supabase
    .from("farmer_leads")
    .update({
      device_dispatched: true,
      linked_dispatch_id: dispatchId,
      funnel_stage: nextFunnelStage,
      lead_status: deriveLeadStatus({
        funnelStage: nextFunnelStage,
        paymentConfirmed: true
      })
    })
    .eq("id", lead.id);

  if (error) {
    redirectWithError(errorPath, error.message);
  }
}

async function updateInstitutionSaleOrderRollup(
  supabase: SupabaseClient,
  orderId: string
) {
  const [{ data: order }, { data: lines }] = await Promise.all([
    supabase
      .from("institution_sale_orders")
      .select("id, payment_status")
      .eq("id", orderId)
      .is("deleted_at", null)
      .maybeSingle(),
    supabase
      .from("institution_sale_order_lines")
      .select("allocation_status")
      .eq("order_id", orderId)
      .is("deleted_at", null)
  ]);

  if (!order) {
    return;
  }

  const orderStatus = rollupInstitutionSaleOrderStatus({
    lineStatuses: (lines ?? []).map((line) => line.allocation_status),
    paymentStatus: order.payment_status
  });

  await supabase
    .from("institution_sale_orders")
    .update({ order_status: orderStatus })
    .eq("id", orderId);
}

async function markInstitutionSaleLineDispatchState({
  supabase,
  dispatchId,
  line,
  deviceId,
  moved,
  errorPath
}: {
  supabase: SupabaseClient;
  dispatchId: string;
  line: InstitutionSaleDispatchSource["line"];
  deviceId: string;
  moved: boolean;
  errorPath: string;
}) {
  const { error } = await supabase
    .from("institution_sale_order_lines")
    .update({
      assigned_device_id: deviceId,
      allocation_status: moved ? "Dispatched" : "Dispatch Requested",
      dispatch_id: dispatchId
    })
    .eq("id", line.id);

  if (error) {
    redirectWithError(errorPath, error.message);
  }

  await updateInstitutionSaleOrderRollup(supabase, line.order_id);
}

async function markInstitutionSaleLeadDispatched({
  supabase,
  dispatchId,
  source,
  errorPath
}: {
  supabase: SupabaseClient;
  dispatchId: string;
  source: InstitutionSaleDispatchSource;
  errorPath: string;
}) {
  const nextFunnelStage =
    source.lead.lead_status === "Lost" || source.lead.lead_status === "Parked"
      ? source.lead.funnel_stage
      : "Device Dispatched";
  const { error } = await supabase
    .from("farmer_leads")
    .update({
      device_dispatched: true,
      linked_dispatch_id: dispatchId,
      linked_institution_id: source.institution.id,
      funnel_stage: nextFunnelStage,
      lead_status: deriveLeadStatus({
        funnelStage: nextFunnelStage,
        paymentConfirmed: true
      })
    })
    .eq("id", source.lead.id);

  if (error) {
    redirectWithError(errorPath, error.message);
  }
}

async function markInstitutionPayerLeadDispatched({
  supabase,
  dispatchId,
  institutionId,
  lead,
  errorPath
}: {
  supabase: SupabaseClient;
  dispatchId: string;
  institutionId: string;
  lead: InstitutionSaleDispatchSource["lead"];
  errorPath: string;
}) {
  const nextFunnelStage =
    lead.lead_status === "Lost" || lead.lead_status === "Parked"
      ? lead.funnel_stage
      : "Device Dispatched";
  const { error } = await supabase
    .from("farmer_leads")
    .update({
      device_dispatched: true,
      linked_dispatch_id: dispatchId,
      linked_institution_id: institutionId,
      funnel_stage: nextFunnelStage,
      lead_status: deriveLeadStatus({
        funnelStage: nextFunnelStage,
        paymentConfirmed: true
      })
    })
    .eq("id", lead.id);

  if (error) {
    redirectWithError(errorPath, error.message);
  }
}

async function applyDispatchedSideEffects({
  supabase,
  profileId,
  dispatchId,
  payload,
  device,
  createMovement,
  errorPath,
  destinationSnapshot
}: {
  supabase: SupabaseClient;
  profileId: string;
  dispatchId: string;
  payload: DispatchInsert | DispatchUpdate;
  device: DispatchDeviceOption;
  createMovement: boolean;
  errorPath: string;
  destinationSnapshot?: DispatchedDestinationSnapshot;
}) {
  const movementDate = payload.dispatch_date ?? todayDate();
  const toHolderType = destinationToHolderType(payload.destination_type);
  const toHolderId =
    destinationSnapshot?.holderId !== undefined
      ? destinationSnapshot.holderId
      : payload.destination_type === "Dealer"
      ? (payload.destination_dealer_id ?? payload.linked_dealer_id ?? null)
      : payload.destination_type === "Institution"
      ? (payload.destination_institution_id ?? payload.linked_institution_id ?? null)
      : payload.destination_type === "Farmer"
      ? (payload.destination_farmer_lead_id ?? payload.linked_farmer_lead_id ?? null)
      : payload.destination_type === "Pilot"
      ? (payload.destination_pilot_id ?? payload.linked_pilot_id ?? null)
      : null;
  const toHolderName =
    destinationSnapshot?.holderName ?? payload.destination_name_snapshot ?? null;
  const toLocationText =
    destinationSnapshot?.locationText !== undefined
      ? destinationSnapshot.locationText
      : locationText(payload);
  const devicePayload: DeviceUpdate = {
    device_status: deviceStatusForMovedDispatch(
      payload.dispatch_status,
      payload.destination_type
    ),
    linked_dispatch_id: dispatchId,
    dispatch_date: movementDate,
    last_movement_date: movementDate,
    current_holder_type: toHolderType,
    current_holder_id: toHolderId,
    current_holder_name_snapshot: toHolderName,
    current_state: payload.destination_state ?? null,
    current_district: payload.destination_district ?? null,
    current_location_text: toLocationText
  };

  if (payload.destination_type === "Dealer") {
    devicePayload.linked_dealer_id =
      payload.destination_dealer_id ?? payload.linked_dealer_id ?? null;
  }

  if (payload.destination_type === "Farmer") {
    devicePayload.linked_farmer_lead_id =
      payload.destination_farmer_lead_id ?? payload.linked_farmer_lead_id ?? null;
    devicePayload.linked_institution_id =
      payload.destination_institution_id ?? payload.linked_institution_id ?? null;
  }

  if (payload.destination_type === "Institution") {
    devicePayload.linked_institution_id =
      payload.destination_institution_id ?? payload.linked_institution_id ?? null;
  }

  if (payload.destination_type === "Pilot") {
    devicePayload.linked_pilot_id =
      payload.destination_pilot_id ?? payload.linked_pilot_id ?? null;
  }

  const { error: deviceError } = await supabase
    .from("devices")
    .update(devicePayload)
    .eq("id", device.id);

  if (deviceError) {
    redirectWithError(errorPath, deviceError.message);
  }

  if (payload.destination_type === "Pilot") {
    await syncPilotDeviceAssignment({
      dispatchId,
      device,
      pilotId: toHolderId ?? null,
      errorPath
    });
  }

  if (!createMovement) {
    return;
  }

  const movementPayload: DeviceMovementInsert = {
    device_id: device.id,
    serial_number_snapshot: device.serial_number,
    movement_date: movementDate,
    movement_type: "Dispatch",
    movement_status: "Completed",
    created_by_user_id: profileId,
    from_holder_type: device.current_holder_type,
    from_holder_id: device.current_holder_id,
    from_holder_name_snapshot: device.current_holder_name_snapshot,
    from_location_text: device.current_location_text,
    to_holder_type: toHolderType,
    to_holder_id: toHolderId,
    to_holder_name_snapshot: toHolderName ?? "Not set",
    to_location_text: toLocationText,
    dispatch_id: dispatchId,
    farmer_lead_id:
      payload.destination_farmer_lead_id ?? payload.linked_farmer_lead_id ?? null,
    dealer_id: payload.destination_dealer_id ?? payload.linked_dealer_id ?? null,
    institution_id:
      payload.destination_institution_id ?? payload.linked_institution_id ?? null,
    pilot_id: payload.destination_pilot_id ?? payload.linked_pilot_id ?? null,
    remarks: "Created from dispatch status change."
  };

  const { error: movementError } = await supabase
    .from("device_movements")
    .insert(movementPayload);

  if (movementError) {
    redirectWithError(errorPath, movementError.message);
  }
}

function pilotDeviceDestinationSnapshot(
  pilot: PilotDispatchSource | null
): DispatchedDestinationSnapshot | undefined {
  if (!pilot) {
    return undefined;
  }

  return {
    holderId: pilot.id,
    holderName: pilot.farmer_name_snapshot,
    locationText: compactLocation(pilot.village, pilot.district, pilot.state)
  };
}

async function syncPilotDeviceAssignment({
  dispatchId,
  device,
  pilotId,
  errorPath
}: {
  dispatchId: string;
  device: DispatchDeviceOption;
  pilotId: string | null;
  errorPath: string;
}) {
  if (!pilotId) {
    redirectWithError(errorPath, "Pilot dispatch is missing its pilot link.");
  }

  // Stock / Dispatch can move stock but does not have general pilot update access.
  const service = createServiceClient();
  const { data, error } = await service
    .from("pilots")
    .update({
      device_id: device.id,
      device_serial_number_snapshot: device.serial_number,
      dispatch_id: dispatchId
    })
    .eq("id", pilotId)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();

  if (error) {
    redirectWithError(errorPath, error.message);
  }

  if (!data) {
    redirectWithError(errorPath, "The linked pilot could not be updated with its device.");
  }
}

function institutionSaleDestinationSnapshot(
  source: InstitutionSaleDispatchSource | null
): DispatchedDestinationSnapshot | undefined {
  if (!source) {
    return undefined;
  }

  return {
    holderId: source.lead.id,
    holderName: source.lead.farmer_name,
    locationText: compactLocation(
      source.lead.village,
      source.lead.district,
      source.lead.state
    )
  };
}

export async function createDispatchAction(formData: FormData) {
  const supabase = await createClient();
  const route = getDispatchRoute(formData);
  const payload = dispatchPayloadFromForm(formData);
  const effectiveRoute = routeFromPayloadFallback(route, payload);
  const validationError = validateDispatchPayload(payload);

  if (validationError) {
    redirectWithError("/dispatches/new", validationError);
  }

  if (reversedDelivery(payload)) redirectWithError("/dispatches/new", dateError);

  const profile = await getCurrentProfile(supabase, "/dispatches/new");
  if (
    effectiveRoute === "Admin Manual Exception" &&
    !hasAnyRole(profile, ["Admin"])
  ) {
    redirectWithError(
      "/dispatches/new",
      "Only Admin can create a manual dispatch exception."
    );
  }

  const farmerSaleLead =
    effectiveRoute === "Paid Farmer Sale"
      ? await getFarmerSaleLeadForDispatch(
          supabase,
          payload.destination_farmer_lead_id,
          "/dispatches/new"
        )
      : null;
  const institutionSaleDispatch =
    effectiveRoute === "Institution Funded Farmer Sale" &&
    Boolean(payload.institution_sale_order_line_id)
      ? await getInstitutionSaleForDispatch(
          supabase,
          payload.institution_sale_order_line_id,
          "/dispatches/new"
        )
      : null;
  const institutionDispatchPayer =
    effectiveRoute === "Institution Funded Farmer Sale" &&
    !institutionSaleDispatch
      ? await getInstitutionPayerForDispatch(
          supabase,
          payload.destination_institution_id,
          "/dispatches/new"
        )
      : null;
  const institutionDispatchLead = institutionDispatchPayer
    ? await getOptionalInstitutionFarmerLeadForDispatch(
        supabase,
        payload.destination_farmer_lead_id,
        institutionDispatchPayer.id,
        "/dispatches/new"
      )
    : null;
  const pilotDispatch =
    effectiveRoute === "Free Pilot"
      ? await getPilotForDispatch(
          supabase,
          payload.destination_pilot_id,
          "/dispatches/new"
        )
      : null;
  const dealerDispatch =
    effectiveRoute === "Dealer Dispatch"
      ? await getDealerForDispatch(
          supabase,
          payload.destination_dealer_id,
          "/dispatches/new"
        )
      : null;

  if (farmerSaleLead) {
    applyFarmerSaleLeadSnapshot(payload, farmerSaleLead);
    if (requiresFreshFarmerSalePayment(
      farmerSaleLead.device_dispatched,
      await hasPriorFarmerSaleDispatch(supabase, farmerSaleLead.id)
    )) {
      payload.dispatch_status = "Pending Payment Confirmation";
      payload.dispatch_date = null;
      payload.payment_confirmed = false;
      payload.payment_confirmed_by_user_id = null;
      payload.payment_confirmed_date = null;
    }
  }

  if (institutionSaleDispatch) {
    await ensureNoOpenDispatchForFarmerLead({
      supabase,
      farmerLeadId: institutionSaleDispatch.lead.id,
      errorPath: "/dispatches/new"
    });
    applyInstitutionSaleDispatchSnapshot(payload, institutionSaleDispatch);
  }

  if (institutionDispatchPayer) {
    if (institutionDispatchLead) {
      await ensureNoOpenDispatchForFarmerLead({
        supabase,
        farmerLeadId: institutionDispatchLead.id,
        errorPath: "/dispatches/new"
      });
    }

    applyInstitutionPayerDispatchSnapshot(
      payload,
      institutionDispatchPayer,
      institutionDispatchLead
    );
  }

  if (pilotDispatch) {
    await ensureNoOpenDispatchForPilot({
      supabase,
      pilotId: pilotDispatch.id,
      errorPath: "/dispatches/new"
    });
    applyPilotDispatchSnapshot(payload, pilotDispatch);
  }

  if (dealerDispatch) {
    applyDealerDispatchSnapshot(payload, dealerDispatch);
    payload.dispatch_status = "Pending Payment Confirmation";
    payload.dispatch_date = null;
  }

  const batchDeviceIds =
    effectiveRoute === "Paid Farmer Sale" ||
    effectiveRoute === "Dealer Dispatch" ||
    effectiveRoute === "Institution Funded Farmer Sale"
      ? batchDeviceIdsFromForm(formData)
      : [];
  const paymentBackedByConfirmedSource = Boolean(
    (farmerSaleLead && payload.payment_confirmed) || institutionSaleDispatch
  );

  if (
    payload.payment_confirmed &&
    !canConfirmPayment(profile) &&
    !paymentBackedByConfirmedSource
  ) {
    redirectWithError(
      "/dispatches/new",
      "Only Accounts or Admin can confirm payment."
    );
  }

  if (institutionSaleDispatch && batchDeviceIds.length > 1) {
    redirectWithError(
      "/dispatches/new",
      "A confirmed institution farmer allocation can receive only one device. Create one dispatch per allocation."
    );
  }

  if (institutionDispatchLead && batchDeviceIds.length > 1) {
    redirectWithError(
      "/dispatches/new",
      "A selected farmer lead can receive only one device in this dispatch. Leave Farmer lead as Assign later when dispatching institution stock in bulk."
    );
  }

  if (
    (farmerSaleLead || dealerDispatch || institutionDispatchPayer) &&
    batchDeviceIds.length > 1
  ) {
    if (payload.dispatch_code) {
      redirectWithError(
        "/dispatches/new",
        "Leave Dispatch code blank when creating a multi-device dispatch. Each device will receive its own dispatch code."
      );
    }

    if (
      ["Dispatched", "Delivered", "Installation Pending", "Installed"].includes(
        payload.dispatch_status ?? ""
      )
    ) {
      redirectWithError(
        "/dispatches/new",
        "Create multi-device dispatches before moving stock. Update each dispatch row when the serial-numbered device is actually sent."
      );
    }

    const devices = await getDevicesForBatchDispatch({
      deviceIds: batchDeviceIds,
      emptyMessage: "Select at least one Fresh Sale device for this dispatch.",
      errorPath: "/dispatches/new",
      supabase
    });

    for (const batchDevice of devices) {
      validateOutboundDispatchDeviceEligibility({
        device: batchDevice,
        errorPath: "/dispatches/new",
        route: effectiveRoute
      });
    }

    await ensureNoOpenDispatchForDevices({
      deviceIds: batchDeviceIds,
      errorPath: "/dispatches/new",
      supabase
    });

    const shouldMarkApproved = advancedStatus(payload.dispatch_status);
    const dealerDispatchGroupId = dealerDispatch ? crypto.randomUUID() : null;
    const batchPayload = { ...payload };
    delete batchPayload.dispatch_code;
    const insertPayloads = devices.map(
      (batchDevice) =>
        ({
          ...batchPayload,
          device_id: batchDevice.id,
          serial_number_snapshot: batchDevice.serial_number,
          product_model: batchDevice.product_model,
          quantity: 1,
          created_by_user_id: profile.id,
          approved_by_user_id: shouldMarkApproved ? profile.id : null,
          dispatched_by_user_id: null,
          payment_confirmed: dealerDispatch ? false : payload.payment_confirmed,
          payment_confirmed_by_user_id: dealerDispatch
            ? null
            : payload.payment_confirmed
              ? (payload.payment_confirmed_by_user_id ?? profile.id)
              : null,
          payment_confirmed_date: dealerDispatch
            ? null
            : payload.payment_confirmed
              ? (payload.payment_confirmed_date ?? todayDate())
              : null,
          dealer_dispatch_group_id: dealerDispatchGroupId,
          dispatch_date: dealerDispatch ||
            (farmerSaleLead && !payload.payment_confirmed)
            ? null
            : payload.dispatch_date
        }) as DispatchInsert
    );

    for (const insertPayload of insertPayloads) {
      if (!canMoveToApprovedOrBeyond(insertPayload)) {
        redirectWithError(
          "/dispatches/new",
          dealerPaymentBlockMessage()
        );
      }
    }

    const { error } = await supabase.from("dispatches").insert(insertPayloads);

    if (error) {
      redirectWithError("/dispatches/new", dispatchWriteErrorMessage(error));
    }

    revalidatePath("/dispatches");
    if (dealerDispatch) {
      revalidatePath("/dealers");
      revalidatePath(`/dealers/${dealerDispatch.id}`);
    }
    if (institutionDispatchPayer) {
      revalidatePath("/institutional-partners");
      revalidatePath(`/institutional-partners/${institutionDispatchPayer.id}`);
    }
    if (institutionDispatchLead) {
      revalidatePath("/farmer-leads");
      revalidatePath(`/farmer-leads/${institutionDispatchLead.id}`);
    }
    if (farmerSaleLead) {
      revalidatePath("/farmer-leads");
      revalidatePath(`/farmer-leads/${farmerSaleLead.id}`);
    }
    redirect(
      `/dispatches?dispatch_type=${encodeURIComponent(
        payload.dispatch_type ?? ""
      )}&destination_type=${encodeURIComponent(
        payload.destination_type ?? ""
      )}&q=${encodeURIComponent(
        dealerDispatch
          ? dealerDispatch.firm_name || dealerDispatch.dealer_name
          : institutionDispatchPayer?.organization_name ??
            farmerSaleLead?.farmer_name ?? ""
      )}&created_count=${devices.length}`
    );
  }

  const device = await getDeviceForDispatch(
    supabase,
    payload.device_id ?? "",
    "/dispatches/new"
  );
  validateOutboundDispatchDeviceEligibility({
    device,
    errorPath: "/dispatches/new",
    route: effectiveRoute
  });
  await ensureNoOpenDispatchForDevices({
    deviceIds: [device.id],
    errorPath: "/dispatches/new",
    supabase
  });
  const now = todayDate();
  const shouldMarkApproved = advancedStatus(payload.dispatch_status);

  if (
    hasMovedDeviceFromWarehouse(payload.dispatch_status) &&
    !canManageDispatch(profile)
  ) {
    redirectWithError(
      "/dispatches/new",
      "Only Stock / Dispatch or Admin can move a dispatch out of warehouse stock."
    );
  }

  const dispatchId = crypto.randomUUID();
  const insertPayload = {
    ...payload,
    id: dispatchId,
    device_id: device.id,
    serial_number_snapshot: device.serial_number,
    product_model: device.product_model,
    quantity: 1,
    created_by_user_id: profile.id,
    approved_by_user_id: shouldMarkApproved ? profile.id : null,
    dispatched_by_user_id: hasMovedDeviceFromWarehouse(payload.dispatch_status)
      ? profile.id
      : null,
    payment_confirmed_by_user_id: payload.payment_confirmed
      ? (payload.payment_confirmed_by_user_id ?? profile.id)
      : null,
    payment_confirmed_date: payload.payment_confirmed
      ? (payload.payment_confirmed_date ?? now)
      : null
  } as DispatchInsert;

  if (!canMoveToApprovedOrBeyond(insertPayload)) {
    redirectWithError(
      "/dispatches/new",
      isDealerDispatch(insertPayload)
        ? dealerPaymentBlockMessage()
        : "Payment must be confirmed before this dispatch can be approved or moved forward."
    );
  }

  const { error } = await supabase
    .from("dispatches")
    .insert(insertPayload);

  if (error) {
    redirectWithError("/dispatches/new", dispatchWriteErrorMessage(error));
  }

  if (institutionSaleDispatch) {
    await markInstitutionSaleLineDispatchState({
      supabase,
      dispatchId,
      line: institutionSaleDispatch.line,
      deviceId: device.id,
      moved: hasMovedDeviceFromWarehouse(insertPayload.dispatch_status),
      errorPath: `/dispatches/${dispatchId}/edit`
    });
  }

  if (hasMovedDeviceFromWarehouse(insertPayload.dispatch_status)) {
    await applyDispatchedSideEffects({
      supabase,
      profileId: profile.id,
      dispatchId,
      payload: insertPayload,
      device,
      createMovement: true,
      destinationSnapshot:
        institutionSaleDestinationSnapshot(institutionSaleDispatch) ??
        pilotDeviceDestinationSnapshot(pilotDispatch),
      errorPath: `/dispatches/${dispatchId}/edit`
    });

    if (farmerSaleLead) {
      await markFarmerSaleLeadDispatched({
        supabase,
        dispatchId,
        lead: farmerSaleLead,
        errorPath: `/dispatches/${dispatchId}/edit`
      });
    }

    if (institutionSaleDispatch) {
      await markInstitutionSaleLeadDispatched({
        supabase,
        dispatchId,
        source: institutionSaleDispatch,
        errorPath: `/dispatches/${dispatchId}/edit`
      });
    }

    if (institutionDispatchPayer && institutionDispatchLead) {
      await markInstitutionPayerLeadDispatched({
        supabase,
        dispatchId,
        institutionId: institutionDispatchPayer.id,
        lead: institutionDispatchLead,
        errorPath: `/dispatches/${dispatchId}/edit`
      });
    }
  }

  if (pilotDispatch) {
    await sendN8nEvent("pilot_dispatch_requested", {
      dueDate: insertPayload.dispatch_date ?? insertPayload.expected_delivery_date,
      nextAction: "Customer Service Team to process the Pilot Stock dispatch.",
      recordCode: insertPayload.dispatch_code ?? pilotDispatch.pilot_code,
      recordType: "Dispatch",
      status: insertPayload.dispatch_status,
      title: `${pilotDispatch.pilot_code} · ${pilotDispatch.pilot_name}`,
      url: appSearchUrl("/dispatches", insertPayload.dispatch_code ?? pilotDispatch.pilot_code)
    });
  }

  revalidatePath("/dispatches");
  revalidatePath("/devices");
  if (farmerSaleLead) {
    revalidatePath("/farmer-leads");
    revalidatePath(`/farmer-leads/${farmerSaleLead.id}`);
  }
  if (institutionSaleDispatch) {
    revalidatePath("/institutional-partners");
    revalidatePath(`/institutional-partners/${institutionSaleDispatch.institution.id}`);
    revalidatePath("/farmer-leads");
    revalidatePath(`/farmer-leads/${institutionSaleDispatch.lead.id}`);
  }
  if (institutionDispatchPayer) {
    revalidatePath("/institutional-partners");
    revalidatePath(`/institutional-partners/${institutionDispatchPayer.id}`);
  }
  if (institutionDispatchLead) {
    revalidatePath("/farmer-leads");
    revalidatePath(`/farmer-leads/${institutionDispatchLead.id}`);
  }
  if (pilotDispatch) {
    revalidatePath("/pilots");
    revalidatePath(`/pilots/${pilotDispatch.id}`);
  }
  if (dealerDispatch) {
    revalidatePath("/dealers");
    revalidatePath(`/dealers/${dealerDispatch.id}`);
  }
  revalidatePath(`/dispatches/${dispatchId}`);
  redirect(`/dispatches/${dispatchId}`);
}

export async function updateDispatchAction(id: string, formData: FormData) {
  const supabase = await createClient();
  const route = getDispatchRoute(formData);
  const payload = dispatchPayloadFromForm(formData);
  const effectiveRoute = routeFromPayloadFallback(route, payload);
  const validationError = validateDispatchPayload(payload);

  if (validationError) {
    redirectWithError(`/dispatches/${id}/edit`, validationError);
  }

  const profile = await getCurrentProfile(supabase, `/dispatches/${id}/edit`);
  const { data: existingData, error: existingError } = await supabase
    .from("dispatches")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null)
    .single();

  if (existingError || !existingData) {
    redirectWithError(`/dispatches/${id}/edit`, "Dispatch was not found.");
  }

  const existing = existingData as Dispatch;
  if (reversedDelivery(payload, existing)) redirectWithError(`/dispatches/${id}/edit`, dateError);


  if (
    effectiveRoute === "Admin Manual Exception" &&
    !hasAnyRole(profile, ["Admin"])
  ) {
    redirectWithError(
      `/dispatches/${id}/edit`,
      "Only Admin can save a manual dispatch exception."
    );
  }

  const existingDispatchMovedDevice = hasMovedDeviceFromWarehouse(
    existing.dispatch_status
  );

  if (existingDispatchMovedDevice && payload.device_id !== existing.device_id) {
    redirectWithError(
      `/dispatches/${id}/edit`,
      "A dispatch that has moved stock cannot be moved to a different device."
    );
  }

  const farmerSaleLead =
    effectiveRoute === "Paid Farmer Sale"
      ? await getFarmerSaleLeadForDispatch(
          supabase,
          payload.destination_farmer_lead_id,
          `/dispatches/${id}/edit`
        )
      : null;
  const institutionSaleDispatch =
    effectiveRoute === "Institution Funded Farmer Sale" &&
    Boolean(payload.institution_sale_order_line_id)
      ? await getInstitutionSaleForDispatch(
          supabase,
          payload.institution_sale_order_line_id,
          `/dispatches/${id}/edit`,
          id
        )
      : null;
  const institutionDispatchPayer =
    effectiveRoute === "Institution Funded Farmer Sale" &&
    !institutionSaleDispatch
      ? await getInstitutionPayerForDispatch(
          supabase,
          payload.destination_institution_id,
          `/dispatches/${id}/edit`
        )
      : null;
  const institutionDispatchLead = institutionDispatchPayer
    ? await getOptionalInstitutionFarmerLeadForDispatch(
        supabase,
        payload.destination_farmer_lead_id,
        institutionDispatchPayer.id,
        `/dispatches/${id}/edit`
      )
    : null;
  const pilotDispatch =
    effectiveRoute === "Free Pilot"
      ? await getPilotForDispatch(
          supabase,
          payload.destination_pilot_id,
          `/dispatches/${id}/edit`
        )
      : null;
  const dealerDispatch =
    effectiveRoute === "Dealer Dispatch"
      ? await getDealerForDispatch(
          supabase,
          payload.destination_dealer_id,
          `/dispatches/${id}/edit`
        )
      : null;

  if (farmerSaleLead) {
    const paymentConfirmedOnForm = payload.payment_confirmed;
    const paymentDateOnForm = payload.payment_confirmed_date;
    applyFarmerSaleLeadSnapshot(payload, farmerSaleLead);
    if (!existing.payment_confirmed) {
      payload.payment_confirmed =
        canConfirmPayment(profile) && Boolean(paymentConfirmedOnForm);
      payload.payment_confirmed_by_user_id = payload.payment_confirmed
        ? profile.id
        : null;
      payload.payment_confirmed_date = payload.payment_confirmed
        ? (paymentDateOnForm ?? todayDate())
        : null;
    }
  }

  if (institutionSaleDispatch) {
    await ensureNoOpenDispatchForFarmerLead({
      supabase,
      farmerLeadId: institutionSaleDispatch.lead.id,
      errorPath: `/dispatches/${id}/edit`,
      existingDispatchId: id
    });
    applyInstitutionSaleDispatchSnapshot(payload, institutionSaleDispatch);
  }

  if (institutionDispatchPayer) {
    if (institutionDispatchLead) {
      await ensureNoOpenDispatchForFarmerLead({
        supabase,
        farmerLeadId: institutionDispatchLead.id,
        errorPath: `/dispatches/${id}/edit`,
        existingDispatchId: id
      });
    }

    applyInstitutionPayerDispatchSnapshot(
      payload,
      institutionDispatchPayer,
      institutionDispatchLead
    );
  }

  if (pilotDispatch) {
    await ensureNoOpenDispatchForPilot({
      supabase,
      pilotId: pilotDispatch.id,
      errorPath: `/dispatches/${id}/edit`,
      existingDispatchId: id
    });
    applyPilotDispatchSnapshot(payload, pilotDispatch);
  }

  if (dealerDispatch) {
    applyDealerDispatchSnapshot(
      payload,
      dealerDispatch,
      dealerPaymentStateForEdit({
        canEditPayment: canConfirmPayment(profile),
        existing,
        payload
      })
    );

    if (
      !existing.payment_confirmed &&
      payload.payment_confirmed &&
      ["Dispatch Requested", "Pending Payment Confirmation"].includes(
        payload.dispatch_status ?? ""
      )
    ) {
      payload.dispatch_status = "Approved for Dispatch";
    }
  }

  const device = await getDeviceForDispatch(
    supabase,
    payload.device_id ?? "",
    `/dispatches/${id}/edit`
  );
  if (!existingDispatchMovedDevice) {
    validateOutboundDispatchDeviceEligibility({
      device,
      errorPath: `/dispatches/${id}/edit`,
      route: effectiveRoute
    });
    await ensureNoOpenDispatchForDevices({
      deviceIds: [device.id],
      existingDispatchId: id,
      errorPath: `/dispatches/${id}/edit`,
      supabase
    });
  }
  const now = todayDate();
  const shouldMarkApproved =
    advancedStatus(payload.dispatch_status) && !existing.approved_by_user_id;
  const movingDeviceFromWarehouse =
    !existingDispatchMovedDevice &&
    hasMovedDeviceFromWarehouse(payload.dispatch_status);
  const shouldMarkDispatched =
    movingDeviceFromWarehouse && !existing.dispatched_by_user_id;
  const submittedPaymentDate =
    payload.payment_confirmed_date ?? existing.payment_confirmed_date ?? null;
  const paymentConfirmationChanged =
    payload.payment_confirmed !== existing.payment_confirmed;
  const paymentConfirmationDateChanged =
    payload.payment_confirmed &&
    submittedPaymentDate !== (existing.payment_confirmed_date ?? null);
  const paymentBackedByConfirmedSource = Boolean(
    farmerSaleLead || institutionSaleDispatch
  );

  if (
    (paymentConfirmationChanged || paymentConfirmationDateChanged) &&
    !canConfirmPayment(profile) &&
    !paymentBackedByConfirmedSource
  ) {
    redirectWithError(
      `/dispatches/${id}/edit`,
      "Only Accounts or Admin can change payment confirmation."
    );
  }

  if (
    movingDeviceFromWarehouse &&
    !canManageDispatch(profile)
  ) {
    redirectWithError(
      `/dispatches/${id}/edit`,
      "Only Stock / Dispatch or Admin can move a dispatch out of warehouse stock."
    );
  }

  const updatePayload = {
    ...payload,
    device_id: device.id,
    serial_number_snapshot: device.serial_number,
    product_model: device.product_model,
    quantity: 1,
    approved_by_user_id: shouldMarkApproved
      ? profile.id
      : existing.approved_by_user_id,
    dispatched_by_user_id: shouldMarkDispatched
      ? profile.id
      : existing.dispatched_by_user_id,
    payment_confirmed_by_user_id: payload.payment_confirmed
      ? (payload.payment_confirmed_by_user_id ??
        existing.payment_confirmed_by_user_id ??
        profile.id)
      : null,
    payment_confirmed_date: payload.payment_confirmed
      ? (payload.payment_confirmed_date ?? existing.payment_confirmed_date ?? now)
      : null
  } as DispatchUpdate;

  if (!canMoveToApprovedOrBeyond(updatePayload)) {
    redirectWithError(
      `/dispatches/${id}/edit`,
      isDealerDispatch(existing)
        ? dealerPaymentBlockMessage()
        : "Payment must be confirmed before this dispatch can be approved or moved forward."
    );
  }

  const { error } = await supabase
    .from("dispatches")
    .update(updatePayload)
    .eq("id", id);

  if (error) {
    redirectWithError(
      `/dispatches/${id}/edit`,
      dispatchWriteErrorMessage(error)
    );
  }

  if (institutionSaleDispatch) {
    await markInstitutionSaleLineDispatchState({
      supabase,
      dispatchId: id,
      line: institutionSaleDispatch.line,
      deviceId: device.id,
      moved: hasMovedDeviceFromWarehouse(updatePayload.dispatch_status),
      errorPath: `/dispatches/${id}/edit`
    });
  }

  if (
    !existingDispatchMovedDevice &&
    hasMovedDeviceFromWarehouse(updatePayload.dispatch_status)
  ) {
    await applyDispatchedSideEffects({
      supabase,
      profileId: profile.id,
      dispatchId: id,
      payload: updatePayload,
      device,
      createMovement: true,
      destinationSnapshot:
        institutionSaleDestinationSnapshot(institutionSaleDispatch) ??
        pilotDeviceDestinationSnapshot(pilotDispatch),
      errorPath: `/dispatches/${id}/edit`
    });

    if (farmerSaleLead) {
      await markFarmerSaleLeadDispatched({
        supabase,
        dispatchId: id,
        lead: farmerSaleLead,
        errorPath: `/dispatches/${id}/edit`
      });
    }

    if (institutionSaleDispatch) {
      await markInstitutionSaleLeadDispatched({
        supabase,
        dispatchId: id,
        source: institutionSaleDispatch,
        errorPath: `/dispatches/${id}/edit`
      });
    }

    if (institutionDispatchPayer && institutionDispatchLead) {
      await markInstitutionPayerLeadDispatched({
        supabase,
        dispatchId: id,
        institutionId: institutionDispatchPayer.id,
        lead: institutionDispatchLead,
        errorPath: `/dispatches/${id}/edit`
      });
    }
  } else if (hasMovedDeviceFromWarehouse(updatePayload.dispatch_status)) {
    await applyDispatchedSideEffects({
      supabase,
      profileId: profile.id,
      dispatchId: id,
      payload: updatePayload,
      device,
      createMovement: false,
      destinationSnapshot:
        institutionSaleDestinationSnapshot(institutionSaleDispatch) ??
        pilotDeviceDestinationSnapshot(pilotDispatch),
      errorPath: `/dispatches/${id}/edit`
    });

    if (farmerSaleLead) {
      await markFarmerSaleLeadDispatched({
        supabase,
        dispatchId: id,
        lead: farmerSaleLead,
        errorPath: `/dispatches/${id}/edit`
      });
    }

    if (institutionSaleDispatch) {
      await markInstitutionSaleLeadDispatched({
        supabase,
        dispatchId: id,
        source: institutionSaleDispatch,
        errorPath: `/dispatches/${id}/edit`
      });
    }

    if (institutionDispatchPayer && institutionDispatchLead) {
      await markInstitutionPayerLeadDispatched({
        supabase,
        dispatchId: id,
        institutionId: institutionDispatchPayer.id,
        lead: institutionDispatchLead,
        errorPath: `/dispatches/${id}/edit`
      });
    }
  }

  revalidatePath("/dispatches");
  revalidatePath(`/dispatches/${id}`);
  revalidatePath("/devices");
  if (farmerSaleLead) {
    revalidatePath("/farmer-leads");
    revalidatePath(`/farmer-leads/${farmerSaleLead.id}`);
  }
  if (institutionSaleDispatch) {
    revalidatePath("/institutional-partners");
    revalidatePath(`/institutional-partners/${institutionSaleDispatch.institution.id}`);
    revalidatePath("/farmer-leads");
    revalidatePath(`/farmer-leads/${institutionSaleDispatch.lead.id}`);
  }
  if (institutionDispatchPayer) {
    revalidatePath("/institutional-partners");
    revalidatePath(`/institutional-partners/${institutionDispatchPayer.id}`);
  }
  if (institutionDispatchLead) {
    revalidatePath("/farmer-leads");
    revalidatePath(`/farmer-leads/${institutionDispatchLead.id}`);
  }
  if (pilotDispatch) {
    revalidatePath("/pilots");
    revalidatePath(`/pilots/${pilotDispatch.id}`);
  }
  if (dealerDispatch) {
    revalidatePath("/dealers");
    revalidatePath(`/dealers/${dealerDispatch.id}`);
  }
  redirect(`/dispatches/${id}`);
}

export async function confirmDealerDispatchPaymentAction(dispatchId: string) {
  const supabase = await createClient();
  const errorPath = `/dispatches/${dispatchId}`;
  const profile = await getCurrentProfile(supabase, errorPath);

  if (!canConfirmPayment(profile)) {
    redirectWithError(errorPath, "Only Accounts or Admin can confirm dealer payment.");
  }

  const { data, error } = await supabase
    .from("dispatches")
    .select(
      [
        "id",
        "dispatch_code",
        "dispatch_status",
        "dispatch_type",
        "destination_name_snapshot",
        "dealer_dispatch_group_id",
        "payment_confirmed",
        "expected_delivery_date"
      ].join(",")
    )
    .eq("id", dispatchId)
    .is("deleted_at", null)
    .single();

  if (error || !data) {
    redirectWithError(errorPath, "Dispatch was not found.");
  }

  const dispatch = data as unknown as Pick<
    Dispatch,
    | "id"
    | "dispatch_code"
    | "dispatch_status"
    | "dispatch_type"
    | "destination_name_snapshot"
    | "dealer_dispatch_group_id"
    | "payment_confirmed"
    | "expected_delivery_date"
  >;

  if (!isDealerDispatch(dispatch)) {
    redirectWithError(errorPath, "Dealer payment can be confirmed only for Dealer Dispatches.");
  }

  if (dispatch.payment_confirmed) {
    redirect(errorPath);
  }

  const paymentDate = todayDate();
  const nextStatus = ["Dispatch Requested", "Pending Payment Confirmation"].includes(
    dispatch.dispatch_status
  )
    ? "Approved for Dispatch"
    : dispatch.dispatch_status;
  const updatePayload = {
    dispatch_status: nextStatus,
    payment_confirmed: true,
    payment_confirmed_by_user_id: profile.id,
    payment_confirmed_date: paymentDate
  };

  let updateQuery = supabase.from("dispatches").update(updatePayload);

  if (dispatch.dealer_dispatch_group_id) {
    updateQuery = updateQuery
      .eq("dealer_dispatch_group_id", dispatch.dealer_dispatch_group_id)
      .eq("dispatch_type", "Dealer Stock Dispatch")
      .eq("payment_confirmed", false)
      .is("deleted_at", null);
  } else {
    updateQuery = updateQuery.eq("id", dispatchId);
  }

  const { data: updatedRows, error: updateError } = await updateQuery.select(
    "id, payment_confirmed, payment_confirmed_date"
  );

  if (updateError) {
    redirectWithError(errorPath, updateError.message);
  }

  if (!updatedRows || updatedRows.length === 0) {
    redirectWithError(
      errorPath,
      "Payment could not be updated. Please refresh the dispatch and try again."
    );
  }

  await sendN8nEvent("dealer_payment_confirmed", {
    dueDate: dispatch.expected_delivery_date,
    nextAction: "Stock / Dispatch can prepare this Dealer Dispatch.",
    recordCode: dispatch.dispatch_code,
    recordType: "Dispatch",
    status: "Payment confirmed",
    title: dispatch.destination_name_snapshot,
    url: appSearchUrl("/dispatches", dispatch.dispatch_code)
  });

  await sendN8nEvent("dealer_dispatch_ready", {
    dueDate: dispatch.expected_delivery_date,
    nextAction: "Mark the Dealer Dispatch as Dispatched after the device is sent.",
    recordCode: dispatch.dispatch_code,
    recordType: "Dispatch",
    status: nextStatus,
    title: dispatch.destination_name_snapshot,
    url: appSearchUrl("/dispatches", dispatch.dispatch_code)
  });

  revalidatePath("/dispatches");
  revalidatePath(errorPath);
  revalidatePath("/my-pending-work");
  revalidatePath("/system-health");
  redirect(errorPath);
}

export async function updateDealerDispatchGroupLogisticsAction(
  dispatchId: string,
  formData: FormData
) {
  const supabase = await createClient();
  const errorPath = dispatchReturnPath(
    formData,
    `/dispatches/${dispatchId}`
  );
  const profile = await getCurrentProfile(supabase, errorPath);

  if (!canManageDispatch(profile)) {
    redirectWithError(
      errorPath,
      "Only Stock / Dispatch or Admin can update dealer dispatch movement."
    );
  }

  const targetStatus = dealerGroupTargetStatus(formData);

  if (!targetStatus) {
    redirectWithError(
      errorPath,
      "Choose Dispatched or Delivered for the dealer dispatch group."
    );
  }

  const { data, error } = await supabase
    .from("dispatches")
    .select("*")
    .eq("id", dispatchId)
    .is("deleted_at", null)
    .single();

  if (error || !data) {
    redirectWithError(errorPath, "Dispatch was not found.");
  }

  const dispatch = data as Dispatch;

  if (!isDealerDispatch(dispatch)) {
    redirectWithError(
      errorPath,
      "Group movement can be updated only for Dealer Dispatches."
    );
  }

  if (!dispatch.dealer_dispatch_group_id) {
    redirectWithError(
      errorPath,
      "This dispatch is not part of a multi-device dealer order."
    );
  }

  const dealerId = dispatch.destination_dealer_id ?? dispatch.linked_dealer_id;
  const { data: groupData, error: groupError } = await supabase
    .from("dispatches")
    .select("*")
    .eq("dealer_dispatch_group_id", dispatch.dealer_dispatch_group_id)
    .eq("dispatch_type", "Dealer Stock Dispatch")
    .is("deleted_at", null)
    .neq("dispatch_status", "Cancelled")
    .order("dispatch_code", { ascending: true });

  if (groupError) {
    redirectWithError(errorPath, groupError.message);
  }

  const groupRows = (groupData ?? []) as Dispatch[];

  if (groupRows.length <= 1) {
    redirectWithError(
      errorPath,
      "This dealer order does not have multiple active dispatch rows to update."
    );
  }

  if (
    dealerId &&
    groupRows.some(
      (row) => (row.destination_dealer_id ?? row.linked_dealer_id) !== dealerId
    )
  ) {
    redirectWithError(
      errorPath,
      "This dealer dispatch group has mixed dealer records. Please contact Admin before moving it."
    );
  }

  const unpaidRows = groupRows.filter((row) => !row.payment_confirmed);

  if (unpaidRows.length) {
    redirectWithError(
      errorPath,
      `Accounts must confirm payment for all devices before group movement. ${unpaidRows.length} device${
        unpaidRows.length === 1 ? "" : "s"
      } still pending.`
    );
  }

  const rowsToUpdate = groupRows.filter((row) =>
    canDealerGroupRowMoveToStatus(row.dispatch_status, targetStatus)
  );

  if (!rowsToUpdate.length) {
    redirectWithError(
      errorPath,
      `No dealer dispatches in this group can be marked ${targetStatus}.`
    );
  }

  const preparedRows: Array<{ device: DispatchDeviceOption; row: Dispatch }> = [];

  for (const row of rowsToUpdate) {
    const device = await getDeviceForDispatch(supabase, row.device_id, errorPath);

    if (!hasMovedDeviceFromWarehouse(row.dispatch_status)) {
      validateOutboundDispatchDeviceEligibility({
        device,
        errorPath,
        route: "Dealer Dispatch"
      });
    }

    preparedRows.push({ device, row });
  }

  const now = todayDate();
  const submittedDispatchDate = textValue(formData, "dispatch_date");
  const submittedDeliveredDate = textValue(formData, "delivered_date");
  const submittedTransport = textValue(formData, "courier_or_transport_name");
  const submittedReference = textValue(formData, "dispatch_reference_number");
  const submittedExpectedDate = textValue(formData, "expected_delivery_date");
  const submittedRemarks = textValue(formData, "delivery_remarks");

  // Check every serial before changing any row in the shipment.
  for (const { row } of preparedRows) {
    const dispatch_date = submittedDispatchDate ?? row.dispatch_date ?? now;
    const delivered_date = targetStatus === "Delivered"
      ? submittedDeliveredDate ?? row.delivered_date ?? dispatch_date
      : row.delivered_date;
    if (reversedDelivery({ dispatch_date, delivered_date }, row)) {
      redirectWithError(errorPath, row.dispatch_code + " — " + dateError);
    }
  }

  for (const { device, row } of preparedRows) {
    const rowWasMoved = hasMovedDeviceFromWarehouse(row.dispatch_status);
    const dispatchDate = submittedDispatchDate ?? row.dispatch_date ?? now;
    const updatePayload: DispatchUpdate = {
      dispatch_status: targetStatus,
      dispatch_date: dispatchDate,
      approved_by_user_id: row.approved_by_user_id ?? profile.id,
      dispatched_by_user_id: row.dispatched_by_user_id ?? profile.id,
      courier_or_transport_name:
        submittedTransport ?? row.courier_or_transport_name,
      dispatch_reference_number:
        submittedReference ?? row.dispatch_reference_number,
      expected_delivery_date: submittedExpectedDate ?? row.expected_delivery_date,
      delivered_date:
        targetStatus === "Delivered"
          ? (submittedDeliveredDate ?? row.delivered_date ?? dispatchDate)
          : row.delivered_date,
      delivery_confirmed:
        targetStatus === "Delivered" ? true : row.delivery_confirmed,
      delivery_remarks: submittedRemarks ?? row.delivery_remarks
    };

    const sideEffectPayload = { ...row, ...updatePayload } as DispatchUpdate;

    if (!canMoveToApprovedOrBeyond(sideEffectPayload)) {
      redirectWithError(errorPath, dealerPaymentBlockMessage());
    }

    const { error: updateError } = await supabase
      .from("dispatches")
      .update(updatePayload)
      .eq("id", row.id);

    if (updateError) {
      redirectWithError(errorPath, dispatchWriteErrorMessage(updateError));
    }

    await applyDispatchedSideEffects({
      supabase,
      profileId: profile.id,
      dispatchId: row.id,
      payload: sideEffectPayload,
      device,
      createMovement: !rowWasMoved,
      errorPath
    });

    revalidatePath(`/dispatches/${row.id}`);
  }

  revalidatePath("/dispatches");
  revalidatePath("/devices");
  revalidatePath("/inventory");

  if (dealerId) {
    revalidatePath("/dealers");
    revalidatePath(`/dealers/${dealerId}`);
  }

  redirectWithQuery(errorPath, {
    saved: "dealer_group_logistics",
    updated_count: String(preparedRows.length),
    status: targetStatus
  });
}

export async function markDealerDispatchGroupDeliveredAction(
  dispatchId: string,
  submittedFormData: FormData
) {
  const formData = new FormData();
  formData.set("dispatch_status", "Delivered");
  const returnPath = textValue(submittedFormData, "return_path");

  if (returnPath) {
    formData.set("return_path", returnPath);
  }

  await updateDealerDispatchGroupLogisticsAction(dispatchId, formData);
}
