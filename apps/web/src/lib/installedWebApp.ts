/** Whether this page runs as an app added to the home screen or installed from the browser. */
export function isInstalledWebApp(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true)
  );
}
