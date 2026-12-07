import { part, plural, useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

/** The ticket and count that mark banked reset credits, as on the Usage page's account legend. */
export function ResetCreditBadge(props: { readonly count: number }) {
  const gt = useGT();
  if (props.count <= 0) return null;
  return (
    <View
      accessible
      accessibilityLabel={gt`${plural(
        { count: props.count },
        {
          one: part`${{ count: props.count }} reset credit banked`,
          other: part`${{ count: props.count }} reset credits banked`,
        },
      )}`}
      className="flex-row items-center gap-1"
    >
      <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
      <Text className="text-xs font-t3-medium tabular-nums text-foreground">{props.count}</Text>
    </View>
  );
}
