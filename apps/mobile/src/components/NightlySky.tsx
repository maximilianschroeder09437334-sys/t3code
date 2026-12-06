import Constants from "expo-constants";
import { View } from "react-native";
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

import { NIGHTLY_SKY, NIGHTLY_SPARKLES, NIGHTLY_STARS, isNightlyStage } from "../lib/nightlyStage";

/** Whether this build is the nightly one. */
export const IS_NIGHTLY_STAGE = isNightlyStage(Constants.expoConfig?.extra?.appVariant);

/**
 * The web's nightly artwork: dark indigo sky with glow and stars, stretched over its parent.
 * `slice` crops from the top left so a wide strip keeps the stars, a button keeps the glow.
 */
export function NightlySky(props: { readonly idPrefix: string; readonly stars?: boolean }) {
  const sky = `${props.idPrefix}-sky`;
  const glow = `${props.idPrefix}-glow`;
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
    >
      <Svg width="100%" height="100%" viewBox="0 0 288 96" preserveAspectRatio="xMinYMin slice">
        <Defs>
          <LinearGradient id={sky} x1="24" y1="0" x2="264" y2="96" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={NIGHTLY_SKY.bottom} />
            <Stop offset="0.5" stopColor={NIGHTLY_SKY.mid} />
            <Stop offset="1" stopColor={NIGHTLY_SKY.top} />
          </LinearGradient>
          <RadialGradient id={glow} cx="216" cy="18" r="110" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={NIGHTLY_SKY.glowHighlight} stopOpacity="0.45" />
            <Stop offset="0.5" stopColor={NIGHTLY_SKY.glowSecondary} stopOpacity="0.18" />
            <Stop offset="1" stopColor={NIGHTLY_SKY.bottom} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Rect width="288" height="96" fill={`url(#${sky})`} />
        <Rect width="288" height="96" fill={`url(#${glow})`} />
        {props.stars === false
          ? null
          : NIGHTLY_STARS.map((star) => (
              <Circle
                key={`${star.cx}-${star.cy}`}
                cx={star.cx}
                cy={star.cy}
                r={star.r}
                fill={NIGHTLY_SKY.line}
                fillOpacity={star.opacity}
              />
            ))}
        {props.stars === false
          ? null
          : NIGHTLY_SPARKLES.map((sparkle) => (
              <Path
                key={`${sparkle.x}-${sparkle.y}`}
                d={`M${sparkle.x - 1.5} ${sparkle.y}H${sparkle.x + 1.5}M${sparkle.x} ${sparkle.y - 1.5}V${sparkle.y + 1.5}`}
                stroke={NIGHTLY_SKY.sparkle}
                strokeOpacity={0.7}
                strokeWidth={0.6}
                strokeLinecap="round"
              />
            ))}
      </Svg>
    </View>
  );
}
