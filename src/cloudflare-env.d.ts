// Bindings from wrangler.jsonc, available to server code through `cloudflare:workers`.
declare module 'cloudflare:workers' {
  export const env: {
    RATE_LIMITS?: import('./server/rate-limit').CounterStore
    OPENAI_API_KEY?: string
  }
}
