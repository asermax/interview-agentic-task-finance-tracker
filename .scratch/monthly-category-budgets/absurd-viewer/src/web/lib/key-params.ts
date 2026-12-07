const KEY_PARAM_NAMES = {
  userId: ["userId", "user_id"],
  wakeAt: ["wakeAt", "wake_at"],
} as const;

const readParam = (params: unknown, names: readonly string[]) => {
  if (params == null || typeof params !== "object") {
    return null;
  }

  const record = params as Record<string, unknown>;
  const name = names.find((candidate) => record[candidate] != null);

  return name == null ? null : String(record[name]);
};

export const keyParams = (params: unknown) => ({
  userId: readParam(params, KEY_PARAM_NAMES.userId),
  wakeAt: readParam(params, KEY_PARAM_NAMES.wakeAt),
});
