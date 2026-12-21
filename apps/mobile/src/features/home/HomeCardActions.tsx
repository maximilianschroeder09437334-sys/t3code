import type { MenuAction } from "@react-native-menu/menu";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { homeCardMarkAction, type HomeCardActionsVariant } from "./homeOnePageRows";
import { T, useGT } from "gt-react-native";

const BUTTON =
  "h-9 flex-row items-center justify-center gap-1 rounded-lg border border-border px-2 active:opacity-70";

/** A button's share of the row: the Snooze menu's native wrapper takes it as a style. */
const EQUAL_SHARE = { flex: 1 } as const;
/** Two per row: a phone card is too narrow for "Mark as read" or "Mark unread" beside two more. */
const HALF_SHARE = { flexGrow: 1, flexShrink: 0, flexBasis: "40%" } as const;

/**
 * A card's Open / Settle / Snooze under the card's text, equal width, so the title and body keep
 * the whole card width. `ask` has no Settle (a live question settles by being answered); `open`
 * is Open only. Cards with a Mark button wrap to two columns.
 */
export function HomeCardActions(props: {
  readonly variant: HomeCardActionsVariant;
  readonly title: string;
  readonly snoozeActions: ReadonlyArray<MenuAction>;
  readonly onSnoozeAction: (event: { readonly nativeEvent: { readonly event: string } }) => void;
  readonly onOpen: () => void;
  readonly onSettle: () => void;
  /** Unread keyed asks offer Mark as read; read ones offer Mark unread. */
  readonly onMarkRead?: () => void;
  readonly onMarkUnread?: () => void;
}) {
  const gt = useGT();
  const mark = homeCardMarkAction(props.variant);
  const share = mark === null ? EQUAL_SHARE : HALF_SHARE;
  return (
    <View accessibilityLabel={gt`Card actions`} className="flex-row flex-wrap items-stretch gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open ${{ title: props.title }}`}
        onPress={props.onOpen}
        className={BUTTON}
        style={share}
      >
        <SymbolView name="arrow.right" size={12} tintColorClassName="accent-icon-muted" />
        <Text className="text-xs font-medium text-foreground">
          <T>Open</T>
        </Text>
      </Pressable>
      {props.variant === "settle" ||
      props.variant === "needs" ||
      props.variant === "blocked" ||
      props.variant === "read" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Settle ${{ title: props.title }}`}
          onPress={props.onSettle}
          className={BUTTON}
          style={share}
        >
          <SymbolView name="checkmark" size={12} tintColorClassName="accent-icon-muted" />
          <Text className="text-xs font-medium text-foreground">
            <T>Settle</T>
          </Text>
        </Pressable>
      ) : null}
      {mark === "read" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Mark ${{ title: props.title }} as read`}
          onPress={props.onMarkRead}
          className={BUTTON}
          style={share}
        >
          <SymbolView name="checkmark" size={12} tintColorClassName="accent-icon-muted" />
          <Text className="text-xs font-medium text-foreground">
            <T>Mark as read</T>
          </Text>
        </Pressable>
      ) : null}
      {mark === "unread" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Mark ${{ title: props.title }} unread`}
          onPress={props.onMarkUnread}
          className={BUTTON}
          style={share}
        >
          <SymbolView
            name="arrow.uturn.backward"
            size={12}
            tintColorClassName="accent-icon-muted"
          />
          <Text className="text-xs font-medium text-foreground">
            <T>Mark unread</T>
          </Text>
        </Pressable>
      ) : null}
      {props.variant === "open" || mark === "unread" ? null : (
        <Menu
          actions={[...props.snoozeActions]}
          onPressAction={props.onSnoozeAction}
          style={share}
          title={gt`Snooze until`}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Choose when to snooze ${{ title: props.title }}`}
            className={BUTTON}
            style={EQUAL_SHARE}
          >
            <SymbolView name="clock" size={12} tintColorClassName="accent-icon-muted" />
            <Text className="text-xs font-medium text-foreground">
              <T>Snooze</T>
            </Text>
          </Pressable>
        </Menu>
      )}
    </View>
  );
}
