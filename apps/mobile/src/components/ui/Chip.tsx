import { GlassView } from "expo-glass-effect";
import { type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { withUniwind } from "uniwind";

import { cn } from "../../lib/cn";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { AppText } from "./AppText";
import { SymbolView, type AppSymbolName } from "./AppSymbol";

const ChipGlass = withUniwind(GlassView, {
  style: { fromClassName: "className" },
  tintColor: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});

// A selected glow chip: primary outline and shadow, so it reads as lit next to flat chips.
const GLOW_CLASS_NAME = "border border-primary shadow-md shadow-primary";

export function Chip(props: {
  readonly label: string;
  readonly selected?: boolean;
  /** "filled" (default) paints a selected chip solid; "glow" outlines and lights it instead. */
  readonly selectedStyle?: "filled" | "glow";
  readonly icon?: AppSymbolName;
  readonly leading?: ReactNode;
  /** Shown muted behind the label. */
  readonly count?: number | undefined;
  readonly trailingIcon?: AppSymbolName;
  readonly size?: "small" | "default";
  readonly glass?: boolean;
  readonly colorScheme?: "light" | "dark";
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
}) {
  const small = props.size === "small";
  const glow = props.selectedStyle === "glow";
  const filled = props.selected === true && !glow;
  const layout = cn(
    "flex-row items-center gap-1.5 rounded-2xl px-3",
    small ? "py-1" : "min-h-8 py-1.5",
  );
  const iconColor = filled ? "accent-primary-foreground" : "accent-icon-muted";
  const content = (
    <>
      {props.leading}
      {props.icon ? (
        <SymbolView name={props.icon} size={15} tintColorClassName={iconColor} />
      ) : null}
      <AppText
        textRole={small ? "caption" : "footnote"}
        numberOfLines={small ? undefined : 1}
        className={cn(
          "shrink",
          !small && "max-w-[180px]",
          !small && "font-t3-medium",
          filled
            ? "text-primary-foreground"
            : props.selected
              ? "text-foreground"
              : "text-foreground-muted",
        )}
      >
        {props.label}
      </AppText>
      {props.count === undefined ? null : (
        <AppText
          textRole={small ? "caption" : "footnote"}
          className={cn(
            "tabular-nums",
            filled ? "text-primary-foreground" : "text-foreground-muted",
          )}
        >
          {props.count}
        </AppText>
      )}
      {props.trailingIcon ? (
        <SymbolView name={props.trailingIcon} size={11} tintColorClassName={iconColor} />
      ) : null}
    </>
  );
  const body =
    props.glass && NATIVE_LIQUID_GLASS_SUPPORTED ? (
      <ChipGlass
        isInteractive
        colorScheme={props.colorScheme}
        tintColorClassName={filled ? "accent-primary" : undefined}
        className={cn(layout, glow && props.selected && GLOW_CLASS_NAME)}
      >
        {content}
      </ChipGlass>
    ) : (
      <View
        className={cn(
          layout,
          glow && props.selected && GLOW_CLASS_NAME,
          filled ? "bg-primary" : small ? "bg-grouped-card" : "bg-subtle",
        )}
      >
        {content}
      </View>
    );
  return props.onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ selected: props.selected, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={6}
      className={props.disabled ? "opacity-45" : "active:opacity-70"}
    >
      {body}
    </Pressable>
  ) : (
    body
  );
}
