import type { Icon } from "@tabler/icons-react-native/types";
import { type ComponentProps, forwardRef } from "react";
import { Path, Svg } from "react-native-svg";

/** Tabler draws a branch with four parts and a commit upright; these match the web's icons. */
function gitGlyph(path: string): Icon {
  return forwardRef<Svg, ComponentProps<Icon>>(function GitGlyph(
    { size = 24, color = "currentColor", strokeWidth = 2, title: _title, ...props },
    ref,
  ) {
    return (
      <Svg
        ref={ref}
        {...props}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <Path d={path} />
      </Svg>
    );
  });
}

export const IconGitBranch = gitGlyph(
  "M15 6a9 9 0 0 0-9 9V3M15 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M3 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
);

export const IconGitCommit = gitGlyph("M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0M3 12h6M15 12h6");
