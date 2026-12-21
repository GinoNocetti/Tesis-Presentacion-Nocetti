import { sql, type Kysely } from "kysely";

export const publicCatalogMigration = {
  async up(db: Kysely<unknown>) {
    await sql`
      alter table inventory_items
        add column first_published_at timestamptz,
        add column catalog_published boolean not null default false,
        add constraint inventory_catalog_available check (
          not catalog_published or (status = 'available' and first_published_at is not null)
        );
      create index inventory_catalog_novelty on inventory_items (first_published_at desc, code desc)
        where catalog_published;
      create function clear_catalog_on_exit() returns trigger language plpgsql as $$
      begin
        if new.status <> 'available' then
          new.catalog_published := false;
        end if;
        return new;
      end;
      $$;
      create trigger inventory_catalog_exit before update of status on inventory_items
        for each row execute function clear_catalog_on_exit();
    `.execute(db);
  },
  async down(db: Kysely<unknown>) {
    await sql`
      drop trigger inventory_catalog_exit on inventory_items;
      drop function clear_catalog_on_exit();
      alter table inventory_items drop column catalog_published, drop column first_published_at;
    `.execute(db);
  },
};
