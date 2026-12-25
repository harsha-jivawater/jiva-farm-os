type Dates = { dispatch_date?: string | null; delivered_date?: string | null };

// HTML date inputs and database DATE columns both use ISO calendar dates.
export function reversedDelivery(row: Dates, previous?: Dates) {
  if (!row.dispatch_date || !row.delivered_date) return false;
  if (previous?.dispatch_date === row.dispatch_date &&
      previous.delivered_date === row.delivered_date) return false;
  return row.delivered_date < row.dispatch_date;
}

export const dateError =
  "Delivery cannot be earlier than dispatch. Check both dates against the shipping records.";
