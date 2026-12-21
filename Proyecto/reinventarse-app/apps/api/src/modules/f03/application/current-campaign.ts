import { sql } from "kysely";
import { businessDate } from "../domain/rules.js";

// Both inventory quotes and public search choose the same current campaign.
export function currentCampaign(category: string, segment: string, now: Date) {
  const date = businessDate(now);
  return sql`(
    select id, name, percent_basis_points from price_campaigns
    where is_active and starts_on <= ${date}::date and ends_on > ${date}::date
      and (scope = 'all' or (scope = 'category' and category_id = ${sql.ref(category)})
        or (scope = 'segment' and segment_id = ${sql.ref(segment)}))
    order by percent_basis_points desc, id
    limit 1
  )`;
}
