import type { MenuAction } from "@react-native-menu/menu";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import type { HomeCardActionsVariant } from "./homeOnePageRows";

const BUTTON =
  "min-h-8 flex-row items-center justify-center gap-1 rounded-lg border border-border px-2.5 py-1.5 active:opacity-70";

/**
 * A card's Open / Settle / Snooze, stacked in one column at the card's right so the text keeps the
 * width, and set apart from any survey options. `ask` has no Settle (a live question settles by
 * being answered); `open` is Open only.
 */
export function HomeCardActions(props: {
  readonly variant: HomeCardActionsVariant;
  readonly title: string;
  readonly snoozeActions: ReadonlyArray<MenuAction>;
  readonly onSnoozeAction: (event: { readonly nativeEvent: { readonly event: string } }) => void;
  readonly onOpen: () => void;
  readonly onSettle: () => void;
}) {
  return (
    <View
      accessibilityLabel="Card actions"
      className="w-[84px] shrink-0 items-stretch gap-1.5 self-start"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${props.title}`}
        onPress={props.onOpen}
        className={BUTTON}
      >
        <Text className="text-xs font-medium text-foreground">Open</Text>
      </Pressable>
      {props.variant === "settle" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Settle ${props.title}`}
          onPress={props.onSettle}
          className={BUTTON}
        >
          <SymbolView name="checkmark" size={12} tintColorClassName="accent-icon-muted" />
          <Text className="text-xs font-medium text-foreground">Settle</Text>
        </Pressable>
      ) : null}
      {props.variant === "open" ? null : (
        <Menu
          actions={[...props.snoozeActions]}
          onPressAction={props.onSnoozeAction}
          title="Snooze until"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Choose when to snooze ${props.title}`}
            className={BUTTON}
          >
            <SymbolView name="clock" size={12} tintColorClassName="accent-icon-muted" />
            <Text className="text-xs font-medium text-foreground">Snooze</Text>
          </Pressable>
        </Menu>
      )}
    </View>
  );
}
