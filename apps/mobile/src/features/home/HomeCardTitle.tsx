import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

/** How many lines a card's title may take before it is cut off. */
export const HOME_CARD_TITLE_LINES = 2;

/** A card's title on a row of its own, full card width, so it is never cut to a word or two. */
export function HomeCardTitle(props: {
  readonly title: string;
  readonly colorClassName: string;
  readonly regenerating: boolean;
}) {
  return (
    <Text
      numberOfLines={HOME_CARD_TITLE_LINES}
      className={cn(
        "text-sm font-semibold",
        props.colorClassName,
        props.regenerating && "opacity-55",
      )}
    >
      {props.title}
    </Text>
  );
}
