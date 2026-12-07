import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useRef, useState } from "react";
import { Pressable, ScrollView, View, type ViewInstance } from "react-native";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useHardwareBack } from "../../lib/backHandler";
import {
  deriveMenuHorizontalPlacement,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { T, useGT } from "gt-react-native";

/** Picker layout, in dp. The list scrolls inside `maxHeight`, so long project lists stay on screen. */
export const PROJECT_PICKER_LAYOUT = {
  width: 320,
  screenMargin: 12,
  anchorGap: 6,
  minHeight: 160,
  iconSize: 24,
} as const;

type Frame = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

/** The project chip above Home's composer, opening a scrollable list of projects with their icons. */
export function HomeProjectPicker(props: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly selected: EnvironmentProject | null;
  readonly disabled?: boolean;
  readonly onSelect: (project: EnvironmentProject) => void;
  readonly onAddProject: () => void;
}) {
  const gt = useGT();
  const [anchor, setAnchor] = useState<Frame | null>(null);
  const [overlay, setOverlay] = useState<Frame | null>(null);
  const [anchorNode, setAnchorNode] = useState<ViewInstance | null>(null);
  const overlayRef = useRef<ViewInstance>(null);
  const open = () => {
    if (props.disabled) return;
    anchorNode?.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
  };
  const close = () => {
    setAnchor(null);
    setOverlay(null);
  };
  useHardwareBack(anchor !== null, () => {
    close();
    return true;
  });

  const placement =
    anchor === null || overlay === null
      ? null
      : {
          horizontal: deriveMenuHorizontalPlacement({
            anchorX: anchor.x - overlay.x,
            anchorWidth: anchor.width,
            overlayWidth: overlay.width,
            desiredWidth: PROJECT_PICKER_LAYOUT.width,
            margin: PROJECT_PICKER_LAYOUT.screenMargin,
            hinge: null,
          }),
          vertical: deriveMenuVerticalPlacement({
            anchorY: anchor.y - overlay.y,
            anchorHeight: anchor.height,
            overlayHeight: overlay.height,
            keyboardInset: 0,
            gap: PROJECT_PICKER_LAYOUT.anchorGap,
            margin: PROJECT_PICKER_LAYOUT.screenMargin,
            minHeight: PROJECT_PICKER_LAYOUT.minHeight,
          }),
        };

  const choose = (project: EnvironmentProject) => {
    close();
    props.onSelect(project);
  };
  const selected = props.selected;
  return (
    <>
      <Pressable
        ref={setAnchorNode}
        collapsable={false}
        accessibilityRole="button"
        accessibilityLabel={gt`Project: ${{ project: selected?.title ?? gt`none` }}`}
        accessibilityHint={gt`Chooses the project the new thread starts in`}
        onPress={open}
        className="flex-row items-center gap-1.5 self-start rounded-full px-2 py-1.5 active:opacity-65"
      >
        {selected ? (
          <ProjectFavicon
            environmentId={selected.environmentId}
            projectTitle={selected.title}
            workspaceRoot={selected.workspaceRoot}
            faviconPath={selected.faviconPath}
            projectIcon={selected.projectIcon}
            size={18}
          />
        ) : (
          <SymbolView
            name="folder"
            size={13}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        )}
        <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
          {selected?.title ?? gt`Choose project`}
        </Text>
        <SymbolView
          name="chevron.down"
          size={11}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
      {anchor === null ? null : (
        <OverlayPortal>
          <View
            ref={overlayRef}
            collapsable={false}
            className="absolute inset-0"
            onLayout={() =>
              overlayRef.current?.measureInWindow((x, y, width, height) =>
                setOverlay({ x, y, width, height }),
              )
            }
          >
            <Pressable
              accessible={false}
              accessibilityLabel={gt`Close project list`}
              className="absolute inset-0"
              onPress={close}
            />
            {placement === null ? null : (
              <View
                accessibilityRole="menu"
                className="absolute overflow-hidden rounded-2xl border border-border bg-card-alt shadow-md"
                style={{ ...placement.horizontal, ...placement.vertical }}
              >
                <ScrollView
                  bounces={false}
                  keyboardShouldPersistTaps="handled"
                  nestedScrollEnabled
                  showsVerticalScrollIndicator
                  style={{ flexShrink: 1 }}
                >
                  {props.projects.map((project) => {
                    const isSelected =
                      selected?.environmentId === project.environmentId &&
                      selected.id === project.id;
                    return (
                      <Pressable
                        key={scopedProjectKey(project.environmentId, project.id)}
                        accessibilityRole="menuitem"
                        accessibilityState={{ selected: isSelected }}
                        onPress={() => choose(project)}
                        className="min-h-12 flex-row items-center gap-3 px-3.5 py-2.5 active:bg-subtle"
                      >
                        <ProjectFavicon
                          environmentId={project.environmentId}
                          projectTitle={project.title}
                          workspaceRoot={project.workspaceRoot}
                          faviconPath={project.faviconPath}
                          projectIcon={project.projectIcon}
                          size={PROJECT_PICKER_LAYOUT.iconSize}
                        />
                        <Text
                          className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                          numberOfLines={2}
                        >
                          {project.title}
                        </Text>
                        {isSelected ? (
                          <SymbolView
                            name="checkmark"
                            size={16}
                            tintColorClassName="accent-primary-text"
                            type="monochrome"
                            weight="semibold"
                          />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <Pressable
                  accessibilityRole="menuitem"
                  accessibilityLabel={gt`Add new project`}
                  onPress={() => {
                    close();
                    props.onAddProject();
                  }}
                  className="min-h-12 flex-row items-center gap-3 border-t border-border px-3.5 py-2.5 active:bg-subtle"
                >
                  <View
                    className="items-center justify-center"
                    style={{
                      width: PROJECT_PICKER_LAYOUT.iconSize,
                      height: PROJECT_PICKER_LAYOUT.iconSize,
                    }}
                  >
                    <SymbolView
                      name="plus"
                      size={18}
                      tintColorClassName="accent-primary-text"
                      type="monochrome"
                    />
                  </View>
                  <Text className="text-sm font-t3-medium text-primary-text">
                    <T>Add new project</T>
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        </OverlayPortal>
      )}
    </>
  );
}
