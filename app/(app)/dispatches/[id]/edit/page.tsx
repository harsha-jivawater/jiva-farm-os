import { readAllRows } from "@/lib/supabase/read-all-rows";
import { notFound } from "next/navigation";
import { DispatchForm } from "@/components/dispatches/dispatch-form";
import { PageHeader } from "@/components/page-header";
import { updateDispatchAction } from "@/app/(app)/dispatches/actions";
import { preferredDispatchDeviceStatuses } from "@/lib/dispatches/options";
import { dealerStatusFilterMap, isOnboardedDealerStatus } from "@/lib/dealers/options";
import {
  mergeFarmerLeadOptions,
  type Dispatch,
  type DispatchDealerOption,
  type DispatchDeviceOption,
  type DispatchFarmerLeadOption,
  type DispatchInstitutionOption,
  type DispatchInstitutionSaleLineOption,
  type DispatchPilotOption
} from "@/lib/dispatches/types";
import { createClient } from "@/lib/supabase/server";
import { getCurrentInternalUser } from "@/lib/users/current-user";
import { canConfirmPayment, hasAnyRole } from "@/lib/users/permissions";
import { dispatchScope } from "@/lib/users/record-scope";

type EditDispatchPageProps = {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{
    error?: string;
  }>;
};

type DispatchPilotLinkRow = {
  id?: string | null;
  linked_pilot_id?: string | null;
  destination_pilot_id?: string | null;
};

const deviceSelectColumns = [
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
].join(",");

const pilotSelectColumns = [
  "id",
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
].join(",");

const farmerLeadSelectColumns = [
  "id",
  "lead_code",
  "farmer_name",
  "mobile_number",
  "village",
  "district",
  "state",
  "funnel_stage",
  "product_recommended",
  "payment_confirmed",
  "device_dispatched",
  "owner_user_id",
  "rsm_user_id",
  "region_id",
  "linked_institution_id"
].join(",");

const dealerSelectColumns = [
  "id",
  "dealer_code",
  "dealer_name",
  "firm_name",
  "contact_number",
  "state",
  "district",
  "dealer_address",
  "dealer_status"
].join(",");

const institutionSelectColumns = [
  "id",
  "business_sector",
  "institution_code",
  "organization_name",
  "main_contact_number",
  "primary_state",
  "districts_covered"
].join(",");

function collectPilotIdsWithOpenDispatch(
  rows: DispatchPilotLinkRow[] | null,
  currentDispatchId: string
) {
  const ids = new Set<string>();

  for (const row of rows ?? []) {
    if (row.id === currentDispatchId) {
      continue;
    }

    for (const value of [row.linked_pilot_id, row.destination_pilot_id]) {
      if (value) {
        ids.add(value);
      }
    }
  }

  return ids;
}

export default async function EditDispatchPage({
  params,
  searchParams
}: EditDispatchPageProps) {
  const { id } = await params;
  const query = await searchParams;
  const supabase = await createClient();
  const currentUser = await getCurrentInternalUser(supabase, "/dispatches");
  const canConfirmDispatchPayment = canConfirmPayment(currentUser);
  const canUseManualException = hasAnyRole(currentUser, ["Admin"]);
  const scope = await dispatchScope(supabase, currentUser);
  let dispatchQuery = supabase
    .from("dispatches")
    .select("*")
    .eq("id", id)
    .is("deleted_at", null);

  if (scope.noRecords) {
    dispatchQuery = dispatchQuery.is("id", null);
  }

  if (scope.orFilter) {
    dispatchQuery = dispatchQuery.or(scope.orFilter);
  }

  const { data, error } = await dispatchQuery.single();

  if (error || !data) {
    notFound();
  }

  const dispatch = data as Dispatch;
  const [
    { data: preferredDevices },
    { data: eligibleLeads },
    { data: pilotAgreedLeads },
    { data: activePilots, error: activePilotsError },
    { data: openPilotDispatches, error: openPilotDispatchesError },
    { data: activeDealers },
    { data: activeInstitutions }
  ] = await Promise.all([
    supabase
      .from("devices")
      .select(deviceSelectColumns)
      .is("deleted_at", null)
      .in("device_status", [...preferredDispatchDeviceStatuses])
      .eq("current_holder_type", "Warehouse")
      .order("serial_number", { ascending: true })
      .limit(200),
    supabase
      .from("farmer_leads")
      .select(farmerLeadSelectColumns)
      .is("deleted_at", null)
      .eq("payment_confirmed", true)
      .eq("device_dispatched", false)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase
      .from("farmer_leads")
      .select(farmerLeadSelectColumns)
      .is("deleted_at", null)
      .eq("funnel_stage", "Pilot Agreed")
      .order("farmer_name", { ascending: true })
      .order("lead_code", { ascending: true })
      .limit(500),
    supabase
      .from("pilots")
      .select(pilotSelectColumns)
      .is("deleted_at", null)
      .not(
        "pilot_status",
        "in",
        "(Cancelled,Closed - Successful,Closed - Failed,Closed - Inconclusive)"
      )
      .order("created_at", { ascending: false })
      .limit(200),
    readAllRows(supabase
      .from("dispatches")
      .select("id, linked_pilot_id, destination_pilot_id")
      .is("deleted_at", null)
      .neq("dispatch_status", "Cancelled")
      .order("id")),
    readAllRows(supabase
      .from("dealers")
      .select(dealerSelectColumns)
      .in("dealer_status", [...dealerStatusFilterMap.Active, ...dealerStatusFilterMap.Dormant])
      .is("deleted_at", null)
      .order("firm_name", { ascending: true, nullsFirst: false })
      .order("dealer_name", { ascending: true })
      .order("id")),
    supabase
      .from("institutions")
      .select(institutionSelectColumns)
      .is("deleted_at", null)
      .order("organization_name", { ascending: true })
      .limit(500)
  ]);
  let devices = (preferredDevices ?? []) as unknown as DispatchDeviceOption[];

  if (!devices.some((device) => device.id === dispatch.device_id)) {
    const { data: selectedDevice } = await supabase
      .from("devices")
      .select(deviceSelectColumns)
      .eq("id", dispatch.device_id)
      .single();

    if (selectedDevice) {
      devices = [
        selectedDevice as unknown as DispatchDeviceOption,
        ...devices
      ];
    }
  }

  let farmerLeads =
    (eligibleLeads ?? []) as unknown as DispatchFarmerLeadOption[];
  let institutionFarmerLeads =
    (pilotAgreedLeads ?? []) as unknown as DispatchFarmerLeadOption[];
  const selectedLeadId =
    dispatch.destination_farmer_lead_id ?? dispatch.linked_farmer_lead_id;

  if (
    selectedLeadId &&
    !farmerLeads.some((lead) => lead.id === selectedLeadId)
  ) {
    const { data: selectedLead } = await supabase
      .from("farmer_leads")
      .select(farmerLeadSelectColumns)
      .eq("id", selectedLeadId)
      .single();

    if (selectedLead) {
      farmerLeads = [
        selectedLead as unknown as DispatchFarmerLeadOption,
        ...farmerLeads
      ];
    }
  }

  const pilotsWithOtherOpenDispatch = collectPilotIdsWithOpenDispatch(
    (openPilotDispatches ?? []) as unknown as DispatchPilotLinkRow[],
    dispatch.id
  );
  let pilots = ((activePilots ?? []) as unknown as DispatchPilotOption[]).filter(
    (pilot) => !pilotsWithOtherOpenDispatch.has(pilot.id)
  );
  const selectedPilotId =
    dispatch.destination_pilot_id ?? dispatch.linked_pilot_id;
  let selectedPilotLoadError: string | null = null;

  if (
    selectedPilotId &&
    !pilots.some((pilot) => pilot.id === selectedPilotId)
  ) {
    const { data: selectedPilot } = await supabase
      .from("pilots")
      .select(pilotSelectColumns)
      .eq("id", selectedPilotId)
      .is("deleted_at", null)
      .single();

    if (selectedPilot) {
      pilots = [selectedPilot as unknown as DispatchPilotOption, ...pilots];
    } else {
      selectedPilotLoadError = "Unable to load the Pilot linked to this Dispatch.";
    }
  }
  const pilotsLoadError =
    selectedPilotLoadError ??
    (activePilotsError || openPilotDispatchesError
      ? "Unable to load eligible pilots for dispatch."
      : null);

  let dealers = (
    (activeDealers ?? []) as unknown as DispatchDealerOption[]
  ).filter((dealer) => isOnboardedDealerStatus(dealer.dealer_status));
  const selectedDealerId =
    dispatch.destination_dealer_id ?? dispatch.linked_dealer_id;

  if (
    selectedDealerId &&
    !dealers.some((dealer) => dealer.id === selectedDealerId)
  ) {
    const { data: selectedDealer } = await supabase
      .from("dealers")
      .select(dealerSelectColumns)
      .eq("id", selectedDealerId)
      .single();

    if (selectedDealer) {
      dealers = [selectedDealer as unknown as DispatchDealerOption, ...dealers];
    }
  }

  let institutions =
    (activeInstitutions ?? []) as unknown as DispatchInstitutionOption[];
  const selectedInstitutionId =
    dispatch.destination_institution_id ?? dispatch.linked_institution_id;

  if (
    selectedInstitutionId &&
    !institutions.some((institution) => institution.id === selectedInstitutionId)
  ) {
    const { data: selectedInstitution } = await supabase
      .from("institutions")
      .select(institutionSelectColumns)
      .eq("id", selectedInstitutionId)
      .single();

    if (selectedInstitution) {
      institutions = [
        selectedInstitution as unknown as DispatchInstitutionOption,
        ...institutions
      ];
    }
  }

  let institutionSaleLines: DispatchInstitutionSaleLineOption[] = [];

  if (dispatch.institution_sale_order_line_id) {
    const { data: line } = await supabase
      .from("institution_sale_order_lines")
      .select("id, order_id, institution_id, farmer_lead_id, product_model")
      .eq("id", dispatch.institution_sale_order_line_id)
      .is("deleted_at", null)
      .maybeSingle();

    const saleLine = line as
      | {
          id: string;
          order_id: string;
          institution_id: string;
          farmer_lead_id: string;
          product_model: string | null;
        }
      | null;

    if (saleLine) {
      const [{ data: order }, { data: institution }, { data: lead }] =
        await Promise.all([
          supabase
            .from("institution_sale_orders")
            .select("id, order_code, payment_received_date")
            .eq("id", saleLine.order_id)
            .maybeSingle(),
          supabase
            .from("institutions")
            .select("id, organization_name")
            .eq("id", saleLine.institution_id)
            .maybeSingle(),
          supabase
            .from("farmer_leads")
            .select(farmerLeadSelectColumns)
            .eq("id", saleLine.farmer_lead_id)
            .maybeSingle()
        ]);

      const farmerLead = lead as unknown as DispatchFarmerLeadOption | null;

      if (order && institution && farmerLead) {
        institutionFarmerLeads = mergeFarmerLeadOptions(institutionFarmerLeads, [
          farmerLead
        ]);
        institutionSaleLines = [
          {
            id: saleLine.id,
            order_id: saleLine.order_id,
            order_code: order.order_code,
            institution_id: saleLine.institution_id,
            organization_name: institution.organization_name,
            farmer_lead_id: saleLine.farmer_lead_id,
            lead_code: farmerLead.lead_code,
            farmer_name: farmerLead.farmer_name,
            mobile_number: farmerLead.mobile_number,
            village: farmerLead.village,
            district: farmerLead.district,
            state: farmerLead.state,
            product_model: saleLine.product_model,
            payment_received_date: order.payment_received_date
          }
        ];
      }
    }
  }

  const updateAction = updateDispatchAction.bind(null, dispatch.id);

  return (
    <section>
      <PageHeader
        eyebrow="Stock movement"
        title="Edit Dispatch"
        description={dispatch.dispatch_code}
      />
      <DispatchForm
        action={updateAction}
        cancelHref={`/dispatches/${dispatch.id}`}
        canConfirmPayment={canConfirmDispatchPayment}
        canUseManualException={canUseManualException}
        dealers={dealers}
        devices={devices}
        dispatch={dispatch}
        error={query.error}
        farmerLeads={farmerLeads}
        institutionFarmerLeads={institutionFarmerLeads}
        institutionOptions={institutions}
        institutionSaleLines={institutionSaleLines}
        mode="edit"
        pilots={pilots}
        pilotsLoadError={pilotsLoadError}
      />
    </section>
  );
}
