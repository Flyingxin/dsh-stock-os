import { createWorkbenchHandler, startWorkbenchServer } from './server.js'

const handler = createWorkbenchHandler({ dataDir: process.env.STOCK_OS_DATA_DIR })
const app = await startWorkbenchServer(handler)
console.log('投资账本  ' + app.url)
console.log('按 Ctrl+C 结束本地服务。')
