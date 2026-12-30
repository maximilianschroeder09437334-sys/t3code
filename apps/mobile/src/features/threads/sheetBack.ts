export function goBackInSheet(
  panel: { canGoBack(): boolean; goBack(): void } | null,
  popSheet: () => void,
): boolean {
  if (panel?.canGoBack()) panel.goBack();
  else popSheet();
  return true;
}
