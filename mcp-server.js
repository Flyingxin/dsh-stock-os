import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { registerTools } from './index.js'

// Stdio MCP reserves stdout for JSON-RPC, including while PDF.js runs.
console.log = console.error
console.info = console.error

const { name, version } = JSON.parse(readFileSync(new URL('./plugin.json', import.meta.url), 'utf8'))
const protocolVersions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const tools = new Map()
registerTools({
  tools: {
    register({ name, description, parameters, execute }) {
      const properties = Object.fromEntries(Object.entries(parameters)
        .map(([key, { required, ...schema }]) => [key, schema]))
      const required = Object.keys(parameters).filter(key => parameters[key].required)
      const inputSchema = { type: 'object', properties, required, additionalProperties: false }
      tools.set(name, { definition: { name, description, inputSchema }, execute })
    },
  },
}, { dataDir: process.env.STOCK_OS_DATA_DIR })

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function matches(value, schema) {
  if (schema.enum && !schema.enum.includes(value)) return false
  if (schema.type === 'object') return isObject(value)
  if (schema.type === 'array') return Array.isArray(value) && value.every(item => matches(item, schema.items))
  if (schema.type === 'number') return Number.isFinite(value)
  if (schema.type === 'integer') return Number.isInteger(value)
  return typeof value === schema.type
}

async function callTool(params) {
  const tool = tools.get(params?.name)
  if (!tool) throw new Error('未知工具')

  const args = params.arguments === undefined ? {} : params.arguments
  if (!isObject(args)) throw new Error('arguments 必须是对象')
  const { required, properties } = tool.definition.inputSchema
  for (const key of required) {
    if (!Object.hasOwn(args, key)) throw new Error(`缺少参数 ${key}`)
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(properties, key) || !matches(value, properties[key])) {
      throw new Error(`参数 ${key} 不符合工具定义`)
    }
  }

  const result = await tool.execute(args)
  if (typeof result.path === 'string' && result.url?.startsWith('/stock-os/')) {
    const url = pathToFileURL(result.path)
    url.hash = new URL(result.url, 'http://localhost').hash
    result.url = url.href
  }
  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    structuredContent: result,
  }
}

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
}

async function handleLine(line) {
  let request
  try {
    request = JSON.parse(line)
  } catch {
    send({ id: null, error: { code: -32700, message: 'Parse error' } })
    return
  }
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    send({ id: null, error: { code: -32600, message: 'Invalid request' } })
    return
  }
  if (!Object.hasOwn(request, 'id')) return

  const { id, method, params } = request
  switch (method) {
    case 'initialize': {
      const requested = params?.protocolVersion
      const protocolVersion = protocolVersions.includes(requested) ? requested : protocolVersions[0]
      send({ id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version } } })
      break
    }
    case 'ping':
      send({ id, result: {} })
      break
    case 'tools/list':
      send({ id, result: { tools: [...tools.values()].map(tool => tool.definition) } })
      break
    case 'tools/call':
      try {
        send({ id, result: await callTool(params) })
      } catch (error) {
        send({ id, result: { isError: true, content: [{ type: 'text', text: error.message }] } })
      }
      break
    default:
      send({ id, error: { code: -32601, message: 'Method not found' } })
  }
}

// Process calls in order so writes in the same session do not race.
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  await handleLine(line)
}
