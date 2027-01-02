export type RemoteRequest = { api: unknown; path: string; revision: number };
export type RemoteResult<T> = RemoteRequest & { data?: T; error: string };

export function remoteView<T>(result: RemoteResult<T> | undefined, request: RemoteRequest) {
  const kept = result?.api === request.api && result?.path === request.path ? result : undefined;
  const current = kept?.revision === request.revision ? kept : undefined;
  return {
    data: current?.data,
    lastForPath: kept?.data,
    error: current?.error ?? "",
    loading: !current,
  };
}
