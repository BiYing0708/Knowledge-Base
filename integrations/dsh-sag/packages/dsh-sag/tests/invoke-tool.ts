import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecutionInput } from '@deepseek-ai/dsh-tools'

/** Exercise one tool using the same batch protocol as the native agent. */
export async function invokeTool(ctx: Context, { callId, name, arguments: args, agent, signal }: ToolExecutionInput) {
  const { results } = await ctx.tools.execute({
    agent,
    signal,
    calls: [{ type: 'tool-call', id: callId, name, arguments: JSON.stringify(args) }],
  })
  const match = results.find(result => result.callId === callId)
  if (!match) throw new Error('No result for test tool ' + name)
  return match.result
}
