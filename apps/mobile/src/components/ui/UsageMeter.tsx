import type { ReactNode } from "react";
import { View } from "react-native";

export function UsageMeter({
  value,
  children,
}: {
  readonly value: number;
  readonly children?: ReactNode;
}) {
  return (
    <View className="h-1.5 overflow-hidden rounded-full bg-subtle">
      <View className="h-full rounded-full bg-foreground" style={{ width: `${value}%` }} />
      {children}
    </View>
  );
}
