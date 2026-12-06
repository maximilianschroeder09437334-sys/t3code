import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

/** The ticket and count that mark banked reset credits, as on the Usage page's account legend. */
export function ResetCreditBadge(props: { readonly count: number }) {
  if (props.count <= 0) return null;
  return (
    <View
      accessible
      accessibilityLabel={`${props.count} reset ${props.count === 1 ? "credit" : "credits"} banked`}
      className="flex-row items-center gap-1"
    >
      <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
      <Text className="text-xs font-t3-medium tabular-nums text-foreground">{props.count}</Text>
    </View>
  );
}
