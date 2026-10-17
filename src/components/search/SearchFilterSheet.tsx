import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import {
  AppText,
  BottomSheet,
  Button,
  Chip,
  Icon,
  Input,
} from "@/components/common";
import { Colors, Spacing } from "@/constants";

interface Option<K> {
  key: K;
  label: string;
}

interface SearchFilterSheetProps<P extends string> {
  visible: boolean;
  priceOptions: readonly Option<P>[];
  distanceOptions: readonly Option<number>[];
  /** The band matching the two price boxes, if any. */
  price: P | null;
  /** Text of the "Tối thiểu" / "Tối đa" boxes (already formatted, e.g. "30.000"). */
  minPriceText: string;
  maxPriceText: string;
  /** Shown under the boxes when the range cannot match anything. */
  priceError?: string;
  distanceKm: number | null;
  topRatedOnly: boolean;
  topRatedLabel: string;
  /** "Xem N kết quả" with the count the current selection gives. */
  resultCount: number;
  onPrice: (key: P | null) => void;
  onMinPriceText: (text: string) => void;
  onMaxPriceText: (text: string) => void;
  onDistance: (km: number | null) => void;
  onTopRated: (value: boolean) => void;
  onReset: () => void;
  onClose: () => void;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: Spacing.s10 }}>
      <AppText variant="label" color="textMuted">
        {title}
      </AppText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: Spacing.sm }}>
        {children}
      </View>
    </View>
  );
}

/**
 * "Bộ lọc" sheet (reference 3.6, Figma 24:1773): price bands with the "Tối thiểu → Tối đa"
 * boxes, distance, rating. Choosing a selected chip again clears it.
 */
export function SearchFilterSheet<P extends string>({
  visible,
  priceOptions,
  distanceOptions,
  price,
  minPriceText,
  maxPriceText,
  priceError,
  distanceKm,
  topRatedOnly,
  topRatedLabel,
  resultCount,
  onPrice,
  onMinPriceText,
  onMaxPriceText,
  onDistance,
  onTopRated,
  onReset,
  onClose,
}: SearchFilterSheetProps<P>) {
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <AppText variant="cardTitle">Bộ lọc</AppText>
        <Pressable accessibilityRole="button" hitSlop={8} onPress={onReset}>
          <AppText variant="label" color="primaryDark">
            Đặt lại
          </AppText>
        </Pressable>
      </View>
      <Group title="Khoảng giá">
        {priceOptions.map((o) => (
          <Chip
            key={o.key}
            label={o.label}
            selected={price === o.key}
            onPress={() => onPrice(price === o.key ? null : o.key)}
          />
        ))}
        <View style={{ width: "100%", gap: Spacing.s6 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: Spacing.s10,
            }}
          >
            <View style={{ flex: 1 }}>
              <Input
                accessibilityLabel="Giá tối thiểu"
                placeholder="Tối thiểu"
                keyboardType="number-pad"
                inputMode="numeric"
                maxLength={9}
                value={minPriceText}
                onChangeText={onMinPriceText}
              />
            </View>
            <View style={{ transform: [{ scaleX: -1 }] }}>
              <Icon name="back" size={18} color={Colors.textFaint} />
            </View>
            <View style={{ flex: 1 }}>
              <Input
                accessibilityLabel="Giá tối đa"
                placeholder="Tối đa"
                keyboardType="number-pad"
                inputMode="numeric"
                maxLength={9}
                value={maxPriceText}
                onChangeText={onMaxPriceText}
              />
            </View>
          </View>
          {priceError ? (
            <AppText variant="caption" color="danger">
              {priceError}
            </AppText>
          ) : null}
        </View>
      </Group>
      <Group title="Khoảng cách tới quán">
        {distanceOptions.map((o) => (
          <Chip
            key={o.key}
            label={o.label}
            selected={distanceKm === o.key}
            onPress={() => onDistance(distanceKm === o.key ? null : o.key)}
          />
        ))}
      </Group>
      <Group title="Khác">
        <Chip
          label={topRatedLabel}
          selected={topRatedOnly}
          onPress={() => onTopRated(!topRatedOnly)}
        />
      </Group>
      <Button
        label={
          resultCount > 0 ? `Xem ${resultCount} kết quả` : "Không có kết quả"
        }
        disabled={resultCount === 0}
        onPress={onClose}
      />
    </BottomSheet>
  );
}
