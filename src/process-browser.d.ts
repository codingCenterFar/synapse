declare module 'process/browser' {
  interface BrowserProcess {
    env: Record<string, string | undefined>;
    browser: true;
    nextTick(callback: (...args: unknown[]) => void, ...args: unknown[]): void;
  }
  const process: BrowserProcess;
  export default process;
}
