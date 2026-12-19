export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string
  ) {
    super(message)
  }
}

export async function api<T>(url: string, settings?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...settings })
  const result = await response.json()
  if (!response.ok)
    throw new RequestError(result.message ?? response.statusText, response.status, result.code)
  return result as T
}
