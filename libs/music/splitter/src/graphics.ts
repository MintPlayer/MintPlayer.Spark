/** What is used of WebGPU here; TypeScript does not know it yet. */
interface Graphics {
  requestAdapter(options: { readonly powerPreference: 'high-performance' }): Promise<{
    readonly features: ReadonlySet<string>;
    readonly info?: { readonly isFallbackAdapter?: boolean };
  } | null>;
}

/** Whether this device has a graphics chip that the fine network can run on. Phones are left out: it takes about 2 GB of memory, which closes their page. */
export async function canSplitFinely(): Promise<boolean> {
  const { gpu, userAgent, maxTouchPoints } = navigator as Navigator & { readonly gpu?: Graphics };
  // An iPad says that it is a Mac, but no Mac has a touch screen.
  if (gpu === undefined || /Android|iPhone|iPad|Mobile/.test(userAgent) || (userAgent.includes('Macintosh') && maxTouchPoints > 1)) return false;
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    return adapter !== null && adapter.features.has('shader-f16') && adapter.info?.isFallbackAdapter !== true;
  } catch {
    return false;
  }
}
