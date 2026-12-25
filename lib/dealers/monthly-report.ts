import { readAllRows } from "@/lib/supabase/read-all-rows";
import { readDealerBatches } from "@/lib/dealers/read-batches";
import { applyLocationFilter } from "@/lib/filters/location";
import type { createClient } from "@/lib/supabase/server";
import type { RecordScope } from "@/lib/users/record-scope";
import {
  dealerAgreementStatusOptions,
  dealerStatusFilterMap,
  dealerStatusOptions,
  dealerTypeOptions,
  isOnboardedDealerStatus,
  priorityOptions,
  trainingStatusOptions
} from "@/lib/dealers/options";
import type { DealerFilters } from "@/lib/dealers/types";

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

type DealerReportDealer = {
  id: string;
  dealer_code: string;
  dealer_name: string;
  firm_name: string | null;
  dealer_status?: string | null;
};

type DealerMovementRow = {
  created_at: string;
  device_id: string;
  from_holder_id: string | null;
  from_holder_type: string | null;
  id: string;
  movement_date: string;
  movement_type: string;
  to_holder_id: string | null;
  to_holder_type: string;
};

type DealerSecondarySaleRow = {
  dealer_id: string | null;
  id: string;
  sale_date: string;
};

type DealerDeviceRow = {
  current_holder_id: string | null;
  dispatch_date: string | null;
  id: string;
  last_movement_date: string | null;
  product_model: string;
  serial_number: string;
};

export type DealerStockAgeBucket = "0–30 days" | "31–60 days" | "61–90 days" | "91+ days" | "Date missing";

export type DealerStockAgingRow = {
  ageBucket: DealerStockAgeBucket;
  ageDays: number | null;
  dealerCode: string;
  dealerId: string;
  dealerName: string;
  productModel: string;
  receivedDate: string | null;
  serialNumber: string;
};

export type DealerSalesStockRow = {
  age0To30: number;
  age31To60: number;
  age61To90: number;
  age91Plus: number;
  ageDateMissing: number;
  currentStock: number;
  dealerCode: string;
  dealerId: string;
  dealerName: string;
  firstPurchaseDate: string | null;
  latestPurchaseDate: string | null;
  purchases: number;
  secondarySales: number;
};

export type DealerMonthlyReportFilters = DealerFilters & {
  dealer_id: string;
  month: number;
  year: number;
};

export type DealerMonthlyReportMetric = "Procurement" | "Sales";

export type DealerMonthlyReportRow = {
  calculatedClosingStock: number;
  currentStock: number;
  dailyCounts: number[];
  dealerCode: string;
  dealerId: string;
  dealerName: string;
  metric: DealerMonthlyReportMetric;
  openingStock: number;
  orderType: "" | "First Order" | "Repeat";
  total: number;
};

export type DealerMonthlyReportSummary = {
  dealerCount: number;
  firstOrderDealers: number;
  repeatOrderDealers: number;
  totalClosingStock: number;
  totalOpeningStock: number;
  totalProcurement: number;
  totalSales: number;
};

export type DealerMonthlyReport = {
  daysInMonth: number;
  filters: DealerMonthlyReportFilters;
  range: {
    end: string;
    start: string;
  };
  rows: DealerMonthlyReportRow[];
  dealerRows: DealerSalesStockRow[];
  stockAgingRows: DealerStockAgingRow[];
  summary: DealerMonthlyReportSummary;
};

const pagedQuerySize = 1_000;

function stockAge(receivedDate: string | null): { bucket: DealerStockAgeBucket; days: number | null } {
  if (!receivedDate) return { bucket: "Date missing", days: null };
  const received = new Date(`${receivedDate.slice(0, 10)}T00:00:00Z`);
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const days = Math.max(0, Math.floor((todayUtc - received.getTime()) / 86_400_000));
  if (days <= 30) return { bucket: "0–30 days", days };
  if (days <= 60) return { bucket: "31–60 days", days };
  if (days <= 90) return { bucket: "61–90 days", days };
  return { bucket: "91+ days", days };
}

export const monthOptions = [
  { value: 1, label: "January" },
  { value: 2, label: "February" },
  { value: 3, label: "March" },
  { value: 4, label: "April" },
  { value: 5, label: "May" },
  { value: 6, label: "June" },
  { value: 7, label: "July" },
  { value: 8, label: "August" },
  { value: 9, label: "September" },
  { value: 10, label: "October" },
  { value: 11, label: "November" },
  { value: 12, label: "December" }
] as const;

const filterColumns = [
  "dealer_status",
  "dealer_type",
  "rsm_user_id",
  "region_id",
  "training_status",
  "dealer_agreement_status",
  "priority"
] as const;

function localDateParts(date: Date) {
  return {
    day: date.getDate(),
    month: date.getMonth(),
    year: date.getFullYear()
  };
}

function formatLocalDate(date: Date) {
  const { day, month, year } = localDateParts(date);

  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function currentMonthDefaults() {
  const { month, year } = localDateParts(new Date());

  return {
    month: month + 1,
    year
  };
}

function safeMonth(value: string) {
  const parsed = Number.parseInt(value, 10);

  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 12
    ? parsed
    : currentMonthDefaults().month;
}

function safeYear(value: string) {
  const parsed = Number.parseInt(value, 10);
  const currentYear = currentMonthDefaults().year;

  return Number.isInteger(parsed) && parsed >= 2020 && parsed <= currentYear + 2
    ? parsed
    : currentYear;
}

function paramValue(
  source: Record<string, string | string[] | undefined> | URLSearchParams,
  key: string
) {
  if (source instanceof URLSearchParams) {
    return source.get(key) ?? "";
  }

  const value = source[key];
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

function optionFilterValue(
  value: string,
  options: ReadonlyArray<{ value: string; label: string }>
) {
  return value && options.some((option) => option.value === value) ? value : "";
}

export function readDealerMonthlyReportFilters(
  source: Record<string, string | string[] | undefined> | URLSearchParams
): DealerMonthlyReportFilters {
  return {
    dealer_agreement_status: optionFilterValue(
      paramValue(source, "dealer_agreement_status"),
      dealerAgreementStatusOptions
    ),
    dealer_id: paramValue(source, "dealer_id"),
    dealer_status: optionFilterValue(
      paramValue(source, "dealer_status"),
      dealerStatusOptions
    ),
    dealer_type: optionFilterValue(
      paramValue(source, "dealer_type"),
      dealerTypeOptions
    ),
    district: paramValue(source, "district"),
    month: safeMonth(paramValue(source, "month")),
    priority: optionFilterValue(paramValue(source, "priority"), priorityOptions),
    q: paramValue(source, "q"),
    region_id: paramValue(source, "region_id"),
    rsm_user_id: paramValue(source, "rsm_user_id"),
    state: paramValue(source, "state"),
    training_status: optionFilterValue(
      paramValue(source, "training_status"),
      trainingStatusOptions
    ),
    year: safeYear(paramValue(source, "year"))
  };
}

export function dealerMonthlyReportRange(filters: DealerMonthlyReportFilters) {
  const monthIndex = filters.month - 1;
  const start = new Date(filters.year, monthIndex, 1);
  const end = new Date(filters.year, monthIndex + 1, 0);

  return {
    daysInMonth: end.getDate(),
    end: formatLocalDate(end),
    start: formatLocalDate(start)
  };
}

export function isCurrentDealerReportMonth(
  filters: Pick<DealerMonthlyReportFilters, "month" | "year">
) {
  const defaults = currentMonthDefaults();

  return filters.month === defaults.month && filters.year === defaults.year;
}

export function dealerReportYearOptions() {
  const currentYear = currentMonthDefaults().year;

  return Array.from({ length: 5 }, (_, index) => currentYear - 2 + index);
}

function searchValue(value: string) {
  return value.replace(/[,%()]/g, " ").trim();
}

function dealerName(dealer: DealerReportDealer) {
  return dealer.firm_name || dealer.dealer_name;
}

function dayIndex(value: string | null | undefined) {
  if (!value) {
    return -1;
  }

  const parsed = Number.parseInt(value.slice(8, 10), 10);
  return Number.isInteger(parsed) ? parsed - 1 : -1;
}

function incrementDay(counts: number[], date: string | null | undefined) {
  const index = dayIndex(date);

  if (index >= 0 && index < counts.length) {
    counts[index] += 1;
  }
}

function countMapValue(map: Map<string, number>, key: string) {
  return map.get(key) ?? 0;
}

function mapIncrement(map: Map<string, number>, key: string) {
  map.set(key, countMapValue(map, key) + 1);
}

function emptyDailyCounts() {
  return Array.from({ length: 31 }, () => 0);
}

function movementIsLater(candidate: DealerMovementRow, current: DealerMovementRow) {
  if (candidate.movement_date !== current.movement_date) {
    return candidate.movement_date > current.movement_date;
  }

  if (candidate.created_at !== current.created_at) {
    return candidate.created_at > current.created_at;
  }

  return candidate.id > current.id;
}

async function loadOpeningMovementRows({
  dealerIds,
  direction,
  startDate,
  supabase
}: {
  dealerIds: string[];
  direction: "from" | "to";
  startDate: string;
  supabase: SupabaseClient;
}) {
  const rows: DealerMovementRow[] = [];

  for (let from = 0; ; from += pagedQuerySize) {
    const holderColumn =
      direction === "to" ? "to_holder_id" : "from_holder_id";
    const holderTypeColumn =
      direction === "to" ? "to_holder_type" : "from_holder_type";
    const { data, error } = await supabase
      .from("device_movements")
      .select(
        [
          "id",
          "device_id",
          "movement_date",
          "movement_type",
          "from_holder_type",
          "from_holder_id",
          "to_holder_type",
          "to_holder_id",
          "created_at"
        ].join(",")
      )
      .eq(holderTypeColumn, "Dealer")
      .in(holderColumn, dealerIds)
      .lt("movement_date", startDate)
      .order("movement_date", { ascending: true })
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pagedQuerySize - 1);

    if (error) {
      throw error;
    }

    const batch = (data ?? []) as unknown as DealerMovementRow[];
    rows.push(...batch);

    if (batch.length < pagedQuerySize) {
      break;
    }
  }

  return rows;
}

async function loadMonthlyProcurementMovements({
  dealerIds,
  endDate,
  startDate,
  supabase
}: {
  dealerIds: string[];
  endDate: string;
  startDate: string;
  supabase: SupabaseClient;
}) {
  const rows: DealerMovementRow[] = [];

  for (let from = 0; ; from += pagedQuerySize) {
    const { data, error } = await supabase
      .from("device_movements")
      .select(
        [
          "id",
          "device_id",
          "movement_date",
          "movement_type",
          "from_holder_type",
          "from_holder_id",
          "to_holder_type",
          "to_holder_id",
          "created_at"
        ].join(",")
      )
      .eq("movement_type", "Dispatch")
      .eq("to_holder_type", "Dealer")
      .in("to_holder_id", dealerIds)
      .gte("movement_date", startDate)
      .lte("movement_date", endDate)
      .order("movement_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pagedQuerySize - 1);

    if (error) {
      throw error;
    }

    const batch = (data ?? []) as unknown as DealerMovementRow[];
    rows.push(...batch);

    if (batch.length < pagedQuerySize) {
      break;
    }
  }

  return rows;
}

async function loadMonthlyDealerSales({
  dealerIds,
  endDate,
  startDate,
  supabase
}: {
  dealerIds: string[];
  endDate: string;
  startDate: string;
  supabase: SupabaseClient;
}) {
  const rows: DealerSecondarySaleRow[] = [];

  for (let from = 0; ; from += pagedQuerySize) {
    const { data, error } = await supabase
      .from("secondary_sales")
      .select("id,dealer_id,sale_date")
      .eq("sale_status", "Confirmed")
      .in("dealer_id", dealerIds)
      .gte("sale_date", startDate)
      .lte("sale_date", endDate)
      .order("sale_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + pagedQuerySize - 1);

    if (error) {
      throw error;
    }

    const batch = (data ?? []) as unknown as DealerSecondarySaleRow[];
    rows.push(...batch);

    if (batch.length < pagedQuerySize) {
      break;
    }
  }

  return rows;
}

async function loadCurrentDealerStock({
  dealerIds,
  supabase
}: {
  dealerIds: string[];
  supabase: SupabaseClient;
}) {
  const rows: DealerDeviceRow[] = [];

  for (let from = 0; ; from += pagedQuerySize) {
    const { data, error } = await supabase
      .from("devices")
      .select("id,current_holder_id,serial_number,product_model,last_movement_date,dispatch_date")
      .eq("current_holder_type", "Dealer")
      .in("current_holder_id", dealerIds)
      .is("deleted_at", null)
      .order("id", { ascending: true })
      .range(from, from + pagedQuerySize - 1);

    if (error) {
      throw error;
    }

    const batch = (data ?? []) as DealerDeviceRow[];

    rows.push(...batch);

    if (batch.length < pagedQuerySize) {
      break;
    }
  }

  return rows;
}

export async function loadDealerMonthlyReport({
  filters,
  scope,
  supabase
}: {
  filters: DealerMonthlyReportFilters;
  scope: RecordScope;
  supabase: SupabaseClient;
}): Promise<DealerMonthlyReport> {
  const range = dealerMonthlyReportRange(filters);
  const cleanedSearch = searchValue(filters.q);
  const fullRange = {
    daysInMonth: range.daysInMonth,
    end: range.end,
    start: range.start
  };

  let dealerQuery = supabase
    .from("dealers")
    .select(
      [
        "id",
        "dealer_code",
        "firm_name",
        "dealer_name",
        "dealer_status",
        "dealer_type",
        "state",
        "district",
        "districts",
        "taluk_or_territory",
        "region_id",
        "rsm_user_id",
        "training_status",
        "dealer_agreement_status",
        "priority"
      ].join(",")
    )
    .is("deleted_at", null)
    .order("firm_name", { ascending: true })
    .order("dealer_name", { ascending: true })
    .order("id", { ascending: true });

  if (scope.noRecords) {
    dealerQuery = dealerQuery.is("id", null);
  }

  if (scope.orFilter) {
    dealerQuery = dealerQuery.or(scope.orFilter);
  }

  if (filters.dealer_id) {
    dealerQuery = dealerQuery.eq("id", filters.dealer_id);
  }

  if (cleanedSearch) {
    dealerQuery = dealerQuery.or(
      [
        `dealer_code.ilike.%${cleanedSearch}%`,
        `dealer_name.ilike.%${cleanedSearch}%`,
        `firm_name.ilike.%${cleanedSearch}%`,
        `contact_number.ilike.%${cleanedSearch}%`,
        `district.ilike.%${cleanedSearch}%`,
        `districts.cs.{${cleanedSearch}}`,
        `taluk_or_territory.ilike.%${cleanedSearch}%`
      ].join(",")
    );
  }

  for (const column of filterColumns) {
    if (filters[column]) {
      if (column === "dealer_status") {
        dealerQuery = dealerQuery.in(
          column,
          dealerStatusFilterMap[filters[column]] ?? [filters[column]]
        );
      } else {
        dealerQuery = dealerQuery.eq(column, filters[column]);
      }
    }
  }

  dealerQuery = applyLocationFilter(dealerQuery, "state", filters.state);

  if (filters.district) {
    dealerQuery = dealerQuery.or(
      [
        `district.ilike.%${filters.district}%`,
        `districts.cs.{${filters.district}}`
      ].join(",")
    );
  }

  const { data: dealerData, error: dealerError } = await readAllRows(dealerQuery);

  if (dealerError) {
    throw dealerError;
  }

  const dealers = ((dealerData ?? []) as unknown as DealerReportDealer[]).filter(
    (dealer) => isOnboardedDealerStatus(dealer.dealer_status)
  );
  const dealerIds = dealers.map((dealer) => dealer.id);

  if (!dealerIds.length) {
    return {
      daysInMonth: fullRange.daysInMonth,
      filters,
      range: {
        end: fullRange.end,
        start: fullRange.start
      },
      rows: [],
      dealerRows: [],
      stockAgingRows: [],
      summary: {
        dealerCount: 0,
        firstOrderDealers: 0,
        repeatOrderDealers: 0,
        totalClosingStock: 0,
        totalOpeningStock: 0,
        totalProcurement: 0,
        totalSales: 0
      }
    };
  }

  const [
    openingInboundRows,
    openingOutboundRows,
    procurementRows,
    saleRows,
    currentStockRows
  ] = await Promise.all([
    readDealerBatches(dealerIds, (dealerIds) => loadOpeningMovementRows({
      dealerIds,
      direction: "to",
      startDate: fullRange.start,
      supabase
    })),
    readDealerBatches(dealerIds, (dealerIds) => loadOpeningMovementRows({
      dealerIds,
      direction: "from",
      startDate: fullRange.start,
      supabase
    })),
    readDealerBatches(dealerIds, (dealerIds) => loadMonthlyProcurementMovements({
      dealerIds,
      endDate: fullRange.end,
      startDate: fullRange.start,
      supabase
    })),
    readDealerBatches(dealerIds, (dealerIds) => loadMonthlyDealerSales({
      dealerIds,
      endDate: fullRange.end,
      startDate: fullRange.start,
      supabase
    })),
    readDealerBatches(dealerIds, (dealerIds) => loadCurrentDealerStock({ dealerIds, supabase }))
  ]);

  const dealerIdSet = new Set(dealerIds);
  const dealerById = new Map(dealers.map((dealer) => [dealer.id, dealer]));
  const currentStockCounts = new Map<string, number>();
  const stockAgingRows: DealerStockAgingRow[] = [];

  for (const device of currentStockRows) {
    if (!device.current_holder_id) continue;
    const dealer = dealerById.get(device.current_holder_id);
    if (!dealer) continue;
    mapIncrement(currentStockCounts, dealer.id);
    const receivedDate = device.last_movement_date ?? device.dispatch_date;
    const age = stockAge(receivedDate);
    stockAgingRows.push({
      ageBucket: age.bucket,
      ageDays: age.days,
      dealerCode: dealer.dealer_code,
      dealerId: dealer.id,
      dealerName: dealerName(dealer),
      productModel: device.product_model,
      receivedDate,
      serialNumber: device.serial_number
    });
  }
  const latestMovementByDevice = new Map<string, DealerMovementRow>();

  for (const movement of [...openingInboundRows, ...openingOutboundRows]) {
    const current = latestMovementByDevice.get(movement.device_id);

    if (!current || movementIsLater(movement, current)) {
      latestMovementByDevice.set(movement.device_id, movement);
    }
  }

  const openingStockCounts = new Map<string, number>();

  for (const movement of latestMovementByDevice.values()) {
    if (
      movement.to_holder_type === "Dealer" &&
      movement.to_holder_id &&
      dealerIdSet.has(movement.to_holder_id)
    ) {
      mapIncrement(openingStockCounts, movement.to_holder_id);
    }
  }

  const procurementDailyCounts = new Map<string, number[]>();

  for (const movement of procurementRows) {
    if (!movement.to_holder_id) {
      continue;
    }

    const dailyCounts =
      procurementDailyCounts.get(movement.to_holder_id) ?? emptyDailyCounts();
    incrementDay(dailyCounts, movement.movement_date);
    procurementDailyCounts.set(movement.to_holder_id, dailyCounts);
  }

  const salesDailyCounts = new Map<string, number[]>();

  for (const sale of saleRows) {
    if (!sale.dealer_id) {
      continue;
    }

    const dailyCounts = salesDailyCounts.get(sale.dealer_id) ?? emptyDailyCounts();
    incrementDay(dailyCounts, sale.sale_date);
    salesDailyCounts.set(sale.dealer_id, dailyCounts);
  }

  const previousProcurementDealerIds = new Set(
    openingInboundRows
      .filter(
        (movement) =>
          movement.movement_type === "Dispatch" &&
          movement.to_holder_type === "Dealer" &&
          movement.to_holder_id
      )
      .map((movement) => movement.to_holder_id as string)
  );
  const rows: DealerMonthlyReportRow[] = [];
  const dealerRows: DealerSalesStockRow[] = [];
  const summary: DealerMonthlyReportSummary = {
    dealerCount: dealers.length,
    firstOrderDealers: 0,
    repeatOrderDealers: 0,
    totalClosingStock: 0,
    totalOpeningStock: 0,
    totalProcurement: 0,
    totalSales: 0
  };

  const purchases = new Map<string, string[]>();
  for (const movements of [openingInboundRows, procurementRows]) {
    for (const movement of movements) {
      if (movement.movement_type !== "Dispatch" || !movement.to_holder_id) continue;
      const dates = purchases.get(movement.to_holder_id) ?? [];
      dates.push(movement.movement_date);
      purchases.set(movement.to_holder_id, dates);
    }
  }
  const aging = new Map<string, Map<DealerStockAgeBucket, number>>();
  for (const device of stockAgingRows) {
    const buckets = aging.get(device.dealerId) ?? new Map<DealerStockAgeBucket, number>();
    buckets.set(device.ageBucket, (buckets.get(device.ageBucket) ?? 0) + 1);
    aging.set(device.dealerId, buckets);
  }

  for (const dealer of dealers) {
    const openingStock = countMapValue(openingStockCounts, dealer.id);
    const procurementCounts =
      procurementDailyCounts.get(dealer.id) ?? emptyDailyCounts();
    const salesCounts = salesDailyCounts.get(dealer.id) ?? emptyDailyCounts();
    const procurementTotal = procurementCounts.reduce((sum, count) => sum + count, 0);
    const salesTotal = salesCounts.reduce((sum, count) => sum + count, 0);
    const calculatedClosingStock = openingStock + procurementTotal - salesTotal;
    const orderType =
      procurementTotal > 0
        ? previousProcurementDealerIds.has(dealer.id)
          ? "Repeat"
          : "First Order"
        : "";
    const currentStock = countMapValue(currentStockCounts, dealer.id);
    const purchaseDates = (purchases.get(dealer.id) ?? []).sort();
    const countBucket = (bucket: DealerStockAgeBucket) => aging.get(dealer.id)?.get(bucket) ?? 0;

    dealerRows.push({
      age0To30: countBucket("0–30 days"),
      age31To60: countBucket("31–60 days"),
      age61To90: countBucket("61–90 days"),
      age91Plus: countBucket("91+ days"),
      ageDateMissing: countBucket("Date missing"),
      currentStock,
      dealerCode: dealer.dealer_code,
      dealerId: dealer.id,
      dealerName: dealerName(dealer),
      firstPurchaseDate: purchaseDates[0] ?? null,
      latestPurchaseDate: purchaseDates.at(-1) ?? null,
      purchases: procurementTotal,
      secondarySales: salesTotal
    });

    if (orderType) {
      if (orderType === "First Order") {
        summary.firstOrderDealers += 1;
      } else {
        summary.repeatOrderDealers += 1;
      }
    }

    summary.totalOpeningStock += openingStock;
    summary.totalProcurement += procurementTotal;
    summary.totalSales += salesTotal;
    summary.totalClosingStock += calculatedClosingStock;

    rows.push(
      {
        calculatedClosingStock,
        currentStock,
        dailyCounts: procurementCounts,
        dealerCode: dealer.dealer_code,
        dealerId: dealer.id,
        dealerName: dealerName(dealer),
        metric: "Procurement",
        openingStock,
        orderType,
        total: procurementTotal
      },
      {
        calculatedClosingStock,
        currentStock,
        dailyCounts: salesCounts,
        dealerCode: dealer.dealer_code,
        dealerId: dealer.id,
        dealerName: dealerName(dealer),
        metric: "Sales",
        openingStock,
        orderType,
        total: salesTotal
      }
    );
  }

  return {
    daysInMonth: fullRange.daysInMonth,
    filters,
    range: {
      end: fullRange.end,
      start: fullRange.start
    },
    rows,
    dealerRows,
    stockAgingRows: stockAgingRows.sort((a, b) => (b.ageDays ?? -1) - (a.ageDays ?? -1)),
    summary
  };
}
