import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { bypass, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { server as mswServer } from './mocks/node.js'
import { startHttp, type HttpServerHandle } from '../transports/http.js'

describe('HTTP transport', () => {
  let handle: HttpServerHandle | undefined
  const createServer = vi.fn(
    () => ({
      connect: vi.fn(),
    }) as unknown as McpServer,
  )

  beforeEach(() => {
    mswServer.use(
      http.all(/http:\/\/127\.0\.0\.1:\d+\/.*/, ({ request }) => fetch(bypass(request))),
    )
  })

  afterEach(async () => {
    if (handle) {
      await handle.close()
      handle = undefined
    }
    vi.clearAllMocks()
  })

  it('serves health checks without auth', async () => {
    handle = await startHttp({
      port: 0,
      host: '127.0.0.1',
      corsOrigin: '*',
      authToken: 'secret',
      createServer,
    })

    const response = await fetch(`${handle.url}/health`)

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      status: 'ok',
      server: 'sevdesk-mcp',
    })
    expect(createServer).not.toHaveBeenCalled()
  })

  it('allows CORS preflight before auth', async () => {
    handle = await startHttp({
      port: 0,
      host: '127.0.0.1',
      corsOrigin: 'https://client.example',
      authToken: 'secret',
      createServer,
    })

    const response = await fetch(`${handle.url}/mcp`, { method: 'OPTIONS' })

    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://client.example')
    expect(response.headers.get('access-control-allow-methods')).toContain('POST')
    expect(response.headers.get('access-control-allow-headers')).toContain('Authorization')
    expect(createServer).not.toHaveBeenCalled()
  })

  it('rejects MCP requests when bearer auth is missing', async () => {
    handle = await startHttp({
      port: 0,
      host: '127.0.0.1',
      corsOrigin: '*',
      authToken: 'secret',
      createServer,
    })

    const response = await fetch(`${handle.url}/mcp`, { method: 'POST' })

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe('Bearer')
    await expect(response.json()).resolves.toEqual({ error: 'Unauthorized' })
    expect(createServer).not.toHaveBeenCalled()
  })

  it('rejects MCP requests when bearer auth is wrong', async () => {
    handle = await startHttp({
      port: 0,
      host: '127.0.0.1',
      corsOrigin: '*',
      authToken: 'secret',
      createServer,
    })

    const response = await fetch(`${handle.url}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer wrong',
      },
    })

    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({ error: 'Unauthorized' })
    expect(createServer).not.toHaveBeenCalled()
  })

  it('returns a closable server handle', async () => {
    const localHandle = await startHttp({
      port: 0,
      host: '127.0.0.1',
      corsOrigin: '*',
      createServer,
    })

    const response = await fetch(`${localHandle.url}/health`)

    expect(response.status).toBe(200)
    expect(localHandle.server.listening).toBe(true)
    await expect(localHandle.close()).resolves.toBeUndefined()
    expect(localHandle.server.listening).toBe(false)
  })
})