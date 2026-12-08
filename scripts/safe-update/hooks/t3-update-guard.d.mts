export function t3UpdateGuard(input: unknown): {
  readonly decision: "allow" | "block";
  readonly reason?: string;
};
