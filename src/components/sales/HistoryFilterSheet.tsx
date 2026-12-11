import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { FormError } from '@/components/catalog/FormError';
import { AppText, Button, Chip, FormSheet, TextField } from '@/components/ui';
import type { BusinessDate } from '@/lib/dates';
import * as api from '@/lib/sales/api';
import {
  DATE_FILTERS,
  dateRange,
  STATUS_FILTERS,
  type DateFilter,
  type DateFilterKind,
  type HistoryFilters,
  type ProductChoice,
} from '@/lib/sales/filters';
import { saleErrorMessage } from '@/lib/sales/messages';
import { formatFrDate, validateRange } from '@/lib/stats/periods';
import { colors, MIN_TOUCH_SIZE, radius, spacing } from '@/theme';

type HistoryFilterSheetProps = {
  visible: boolean;
  filters: HistoryFilters;
  today: BusinessDate;
  onClose: () => void;
  onApply: (filters: HistoryFilters) => void;
  onReset: () => void;
};

/** Date, status and product filters. Changes apply only with "Appliquer les filtres". */
export function HistoryFilterSheet({ visible, filters, today, onClose, onApply, onReset }: HistoryFilterSheetProps) {
  return (
    <FormSheet visible={visible} title="Filtrer l’historique" onClose={onClose}>
      {/* Mounted fresh each time the sheet opens, so the draft starts from the active filters. */}
      {visible ? <FilterForm filters={filters} today={today} onApply={onApply} onReset={onReset} /> : null}
    </FormSheet>
  );
}

function FilterForm({ filters, today, onApply, onReset }: Omit<HistoryFilterSheetProps, 'visible' | 'onClose'>) {
  const [dateKind, setDateKind] = useState<DateFilterKind>(filters.date.kind);
  const initialRange = dateRange(filters.date, today) ?? { from: today, to: today };
  const [fromText, setFromText] = useState(formatFrDate(initialRange.from));
  const [toText, setToText] = useState(formatFrDate(initialRange.to));
  const [status, setStatus] = useState(filters.status);
  const [product, setProduct] = useState<ProductChoice | null>(filters.product);
  const [error, setError] = useState<string | null>(null);

  function apply() {
    let date: DateFilter;
    if (dateKind === 'custom') {
      const result = validateRange(fromText, toText, today);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      date = { kind: 'custom', from: result.period.from, to: result.period.to };
    } else {
      date = { kind: dateKind } as DateFilter;
    }
    onApply({ ...filters, date, status, product });
  }

  return (
    <View style={styles.form}>
      <Section title="Période">
        <View style={styles.chips}>
          {DATE_FILTERS.map(({ kind, label }) => (
            <Chip
              key={kind}
              label={label}
              selected={dateKind === kind}
              onPress={() => {
                setDateKind(kind);
                setError(null);
              }}
            />
          ))}
        </View>
        {dateKind === 'custom' ? (
          <View style={styles.dates}>
            <TextField
              label="Du"
              value={fromText}
              onChangeText={(t) => {
                setFromText(t);
                setError(null);
              }}
              placeholder="JJ/MM/AAAA"
              keyboardType="numbers-and-punctuation"
              maxLength={10}
              autoCorrect={false}
            />
            <TextField
              label="Au (inclus)"
              value={toText}
              onChangeText={(t) => {
                setToText(t);
                setError(null);
              }}
              placeholder="JJ/MM/AAAA"
              keyboardType="numbers-and-punctuation"
              maxLength={10}
              autoCorrect={false}
              hint="Jusqu’à aujourd’hui, 366 jours au maximum. Dates en heure de Tunis."
              onSubmitEditing={apply}
            />
          </View>
        ) : null}
      </Section>

      <Section title="Statut">
        <View style={styles.chips}>
          {STATUS_FILTERS.map(({ status: s, label }) => (
            <Chip key={s} label={label} selected={status === s} onPress={() => setStatus(s)} />
          ))}
        </View>
      </Section>

      <Section title="Produit">
        <ProductPicker selected={product} onSelect={setProduct} />
      </Section>

      <FormError message={error} />
      <Button label="Appliquer les filtres" icon="checkmark" onPress={apply} fullWidth />
      <Button label="Réinitialiser les filtres" variant="ghost" icon="refresh" onPress={onReset} fullWidth />
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="subheading" accessibilityRole="header">
        {title}
      </AppText>
      {children}
    </View>
  );
}

/** Products that appear in the sales (active or deactivated), loaded once when the sheet opens. */
function ProductPicker({
  selected,
  onSelect,
}: {
  selected: ProductChoice | null;
  onSelect: (p: ProductChoice | null) => void;
}) {
  const [products, setProducts] = useState<api.HistoryProduct[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let active = true;
    api.fetchHistoryProducts().then(
      (rows) => {
        if (active) setProducts(rows);
      },
      (e: unknown) => {
        if (active) setError(saleErrorMessage(e, 'load'));
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  const visible = useMemo(() => {
    if (!products) return [];
    const q = normalize(query);
    return q
      ? products.filter((p) => normalize(p.name).includes(q) || p.soldNames.some((n) => normalize(n).includes(q)))
      : products;
  }, [products, query]);

  if (error) {
    return (
      <View style={styles.section}>
        <FormError message={error} />
        <Button
          label="Réessayer"
          variant="secondary"
          icon="refresh"
          onPress={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        />
      </View>
    );
  }
  if (!products) return <AppText color="textSecondary">Chargement des produits…</AppText>;
  if (products.length === 0) return <AppText color="textSecondary">Aucun produit vendu pour le moment.</AppText>;

  return (
    <View style={styles.section}>
      {products.length > 8 ? (
        <TextField label="Chercher un produit" value={query} onChangeText={setQuery} placeholder="Nom du produit" />
      ) : null}
      <View style={styles.options}>
        <ProductOption label="Tous les produits" selected={selected === null} onPress={() => onSelect(null)} />
        {visible.map((p) => {
          const old = p.soldNames.filter((n) => n !== p.name);
          const details = [
            p.active ? null : 'Désactivé',
            old.length ? `vendu sous « ${old.join(' », « ')} »` : null,
          ].filter(Boolean);
          return (
            <ProductOption
              key={p.id}
              label={p.name}
              detail={details.length ? details.join(' · ') : undefined}
              selected={selected?.id === p.id}
              onPress={() => onSelect({ id: p.id, name: p.name, active: p.active })}
            />
          );
        })}
      </View>
      {visible.length === 0 ? <AppText color="textSecondary">Aucun produit ne correspond.</AppText> : null}
    </View>
  );
}

function ProductOption({
  label,
  detail,
  selected,
  onPress,
}: {
  label: string;
  detail?: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      onPress={onPress}
      style={({ pressed }) => [styles.option, selected && styles.optionSelected, pressed && styles.pressed]}>
      <Ionicons
        name={selected ? 'radio-button-on' : 'radio-button-off'}
        size={20}
        color={selected ? colors.primary : colors.textSecondary}
      />
      <View style={styles.flex}>
        <AppText variant="subheading">{label}</AppText>
        {detail ? (
          <AppText variant="caption" color="textSecondary">
            {detail}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

const styles = StyleSheet.create({
  form: { gap: spacing.lg },
  section: { gap: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  dates: { gap: spacing.md },
  options: { gap: spacing.xs },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  pressed: { opacity: 0.85 },
  flex: { flex: 1 },
});
