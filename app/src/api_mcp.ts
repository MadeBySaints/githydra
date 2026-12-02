import { invoke } from '@tauri-apps/api/core'

export type McpTool = { name: string; description: string; read_only: boolean }

export const mcpApi = {
  exePath: () => invoke<string>('mcp_exe_path'),
  tools: () => invoke<McpTool[]>('mcp_tools'),
}
