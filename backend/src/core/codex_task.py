"""One Bug, worktree and Codex thread. Host owns verification and delivery."""
import asyncio
from pathlib import Path

import aiosqlite

from ..agent.nodes import fetch_bug_node, record_source_operation, thinking_stream
from ..config import get_settings
from . import codex_agent, conversation
from .acceptance import acceptance_plan
from .preview_manager import stop_preview
from .projects import resolve_project_config
from .repair_executor import changed_files, git, prepare_worktree, verify_and_commit_repair


async def run(runner, agent_id, task):
    runtime = runner.agent_states[agent_id]
    state = runtime['state']
    state.update(bug_id=task.bug_id, input_snapshot=task.input_snapshot, stage='fixing', error=None)
    runtime['status'] = 'running'
    task.status = 'running'

    async def save(message):
        await runner._save_status(agent_id, task, 'busy', 'fixing', message)

    async def checkpoint(thread_id):
        if not state.get('codex_thread'):
            state['codex_thread'] = thread_id
            await save('已建立 Codex 对话')

    try:
        await save('正在连接本地 Codex')
        async with aiosqlite.connect(conversation.db_path()) as db:
            db.row_factory = aiosqlite.Row
            bug = await (await db.execute('SELECT * FROM bugs WHERE bug_id=?', (task.bug_id,))).fetchone()
            config = await resolve_project_config(db, dict(bug))
        fetched = await fetch_bug_node(state)
        if fetched.get('error'):
            raise ValueError(fetched['error'])
        state.update(fetched, stage='fixing')
        info = state['bug_info']
        info['assigned_agent_id'] = agent_id
        await stop_preview(agent_id)
        if not state.get('worktree_path'):
            state.update(await prepare_worktree(config))
            async with aiosqlite.connect(conversation.db_path()) as db:
                await db.execute('UPDATE agents SET worktree_path=? WHERE agent_id=?', (state['worktree_path'], agent_id))
                await db.commit()
            await save('已创建隔离工作树：' + state['worktree_path'])
        cwd = state['worktree_path']
        if not Path(cwd).is_dir() or await git(cwd, 'branch', '--show-current') != state['repair_branch']:
            raise ValueError('原 Codex 工作树或修复分支不可用')
        stream = thinking_stream(state)
        inputs = []
        if not state.get('codex_started'):
            prompt = f"请调查并修复 Bug：{info['title']}\n{info.get('description', '')}\n{info.get('supplement_notes', '')}"
            inputs = codex_agent.content(prompt, info.get('agent_images', []))
        pending = await conversation.pending(agent_id)
        for item in pending:
            inputs.extend(codex_agent.content(item['text'], item['images']))
        if not inputs:
            inputs = codex_agent.content('请在原会话中继续上次任务，检查当前工作树和最近的验证结果。')

        async def accepted():
            if not state.get('codex_started'):
                state['codex_started'] = True
                await save('Codex 已接收 Bug')
            await conversation.delivered(agent_id, [item['id'] for item in pending])

        for attempt in range(3):
            answer = await asyncio.wait_for(codex_agent.run_turn(cwd, state.get('codex_thread'), inputs, stream,
                                                                checkpoint, accepted), get_settings().agent_timeout)
            if answer:
                state['fix_summary'] = answer
            if await git(cwd, 'rev-parse', 'HEAD') != (state.get('git_commit_hash') or state['base_commit']):
                raise ValueError('工作树提交发生变化，已停止自动交付')
            if not await changed_files(cwd):
                if not state.get('codex_rework') and state.get('git_commit_hash') and state.get('test_results', {}).get('passed'):
                    break
                state['stage'] = 'waiting_for_reply'
                task.status = runtime['status'] = 'paused'
                await runner._save_status(agent_id, task, 'paused', 'fixing', 'Codex 正在等待回复')
                return
            verified = await verify_and_commit_repair(cwd, config.get('test_command'), task.bug_id,
                state['repair_branch'], state['base_commit'], bug_title=info['title'], previous_commit=state.get('git_commit_hash'),
                sandbox_commands=True)
            state.update(verified)
            tests = verified['test_results']
            if tests['passed']:
                state['codex_rework'] = False
                tests['acceptance_version'] = acceptance_plan(None)['version']
                break
            error = f"验证失败（退出码 {tests['exit_code']}）\n{tests['output'][-3000:]}"
            await record_source_operation(state, error, 'warning')
            if attempt == 2:
                raise ValueError(error)
            inputs = codex_agent.content(error + '\n请根据实际输出继续修复。')
        state['stage'] = 'awaiting_confirmation'
        task.status = runtime['status'] = 'awaiting_confirmation'
        runtime['progress'] = 90
        await runner._save_status(agent_id, task, 'awaiting_confirmation', 'awaiting_confirmation', '代码已通过验证，请验收')
    except asyncio.CancelledError:
        await runner._record_cancellation(agent_id, task)
        raise
    except Exception as exc:
        detail = str(exc) or type(exc).__name__
        task.status = runtime['status'] = 'failed'
        state.update(stage='failed', error=detail)
        await runner._save_status(agent_id, task, 'error', 'failed', f'Codex 执行失败：{detail}')
