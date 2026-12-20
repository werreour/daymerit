-- Workers on 0051 already claim turns exclusively in shortcut_leases.
-- Retire the old writer guard without touching active leases or quota counters.
DROP TRIGGER respect_shortcut_leases;
