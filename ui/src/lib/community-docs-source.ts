export type CommunityPageSource = Record<string, () => Promise<string>>;

function asPageSource(files: Record<string, unknown>): CommunityPageSource {
  return Object.fromEntries(
    Object.entries(files).filter(
      (entry): entry is [string, () => Promise<string>] => typeof entry[1] === "function",
    ),
  );
}

function loadBundledPageSource(): CommunityPageSource {
  try {
    return asPageSource(
      import.meta.glob(["../content/communities/*/*.txt", "../content/communities/.gitkeep"], {
        query: "?raw",
        import: "default",
      }),
    );
  } catch {
    return {};
  }
}

export const bundledCommunityPageSource: CommunityPageSource = loadBundledPageSource();
