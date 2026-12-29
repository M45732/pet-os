-- Supabase projects created since 2026-05-30 no longer grant table privileges in `public` to
-- anon, authenticated and service_role by default
-- (https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically).
-- Client grants are already explicit in every migration, and service-role writes go through
-- security definer functions. Only these direct service-role reads need a grant:
-- the pet snapshot and adventure check for physical bodies (apps/web/src/lib/api/body-db.ts,
-- pet-read.ts) and the health check (apps/web/src/app/api/health/route.ts).
grant select on public.pets, public.pet_states, public.pet_activities, public.adventures,
  public.billing_config to service_role;
