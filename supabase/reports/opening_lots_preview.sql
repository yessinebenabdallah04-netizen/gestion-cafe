-- CaféManager — preview of the opening lots (Phase 15.1). READ-ONLY.
-- Shows, for every product, the opening lot that the migration
-- 20261222120000_stock_lots_fifo.sql would create. One SELECT: it changes nothing.
-- Run it in the Supabase SQL Editor BEFORE that migration, with Phase 14 applied.
--
-- Error "relation public.product_stock does not exist" = the Phase 14 migration
-- is not applied: there is no recorded stock, so no opening lot to review.
--
-- The recorded price is proposed only when the history proves that the unit
-- never changed: exactly one first count ("initial"), every movement in today's
-- unit, and an unbroken history from zero to today's quantity.
select
  p.name as "Produit",
  case when st.product_id is null then 'Non suivi' when st.tracking then 'Suivi' else 'Suivi arrêté' end as "Suivi du stock",
  (st.quantity_milli / 1000.0)::numeric(20, 3) as "Stock restant",
  case st.unit when 'piece' then 'pièce' when 'bottle' then 'bouteille' when 'packet' then 'paquet' when 'box' then 'carton'
               when 'l' then 'L' when 'ml' then 'mL' else st.unit end as "Unité",
  (st.purchase_price_millimes / 1000.0)::numeric(20, 3) as "Prix d'achat enregistré (DT par unité)",
  case when k.known then (round(st.quantity_milli::numeric * st.purchase_price_millimes / 1000) / 1000)::numeric(20, 3) end
    as "Coût proposé du lot (DT)",
  case when coalesce(st.quantity_milli, 0) = 0 then 'Aucun lot' when k.known then 'Connu' else 'Inconnu' end as "Coût",
  case when st.product_id is null then 'Produit non suivi : aucun lot'
       when st.quantity_milli = 0 then 'Stock vide : aucun lot'
       when k.known then 'Prix enregistré'
       when st.purchase_price_millimes is null then 'Prix non renseigné'
       when st.purchase_price_millimes = 0 then 'Prix à zéro : à confirmer'
       when h.other_unit then 'Unité changée : prix à vérifier'
       else 'Historique insuffisant — à vérifier' end as "Explication"
from public.products p
left join public.product_stock st on st.product_id = p.id
-- <opening-lot-rule> (same text in the migration and in the report; npm run test:db compares them)
cross join lateral (
  -- Every movement keeps the unit it was recorded in. No movement: other_unit
  -- is null or false and complete is false.
  select bool_or(m.unit <> st.unit) as other_unit,
         count(*) filter (where m.type = 'initial') = 1
           and bool_and(m.before_milli = m.previous_after and (m.type = 'initial' or not m.is_first))
           and (array_agg(m.after_milli order by m.seq desc))[1] = st.quantity_milli as complete
  from (
    select sm.seq, sm.type, sm.unit, sm.before_milli, sm.after_milli,
           lag(sm.after_milli, 1, 0::bigint) over (order by sm.seq) as previous_after,
           row_number() over (order by sm.seq) = 1 as is_first
    from public.stock_movements sm where sm.product_id = st.product_id
  ) m
) h
cross join lateral (
  select coalesce(st.quantity_milli > 0 and st.purchase_price_millimes > 0 and h.complete and not h.other_unit, false) as known
) k
-- </opening-lot-rule>
order by case when coalesce(st.quantity_milli, 0) = 0 then 3 when k.known then 2 else 1 end, p.name
