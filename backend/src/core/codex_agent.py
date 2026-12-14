"""Drive a local Codex app-server over stdio. A saved thread survives process restarts."""
import asyncio
import json
import os
import shutil
import signal
from contextlib import asynccontextmanager, suppress

from .agent_tools import command_env
from .observability import sanitize


class AppServer:
    def __init__(self, process):
        self.process = process
        self.sequence = 0

    async def send(self, message):
        self.process.stdin.write(json.dumps(message, ensure_ascii=False).encode() + b'\n')
        await self.process.stdin.drain()

    async def receive(self):
        while True:
            line = await self.process.stdout.readline()
            if not line:
                raise ValueError('Codex app-server 已退出，请检查本机 CLI 版本和登录状态')
            message = json.loads(line)
            if 'method' not in message or 'id' not in message:
                return message
            # This integration never grants escalation or delegates interactive tools.
            await self.send({'id': message['id'], 'error': {'code': -32601, 'message': 'Interactive requests are unavailable'}})

    async def request(self, method, params, notify=None):
        self.sequence += 1
        await self.send({'id': self.sequence, 'method': method, 'params': params})
        while True:
            message = await self.receive()
            if message.get('id') == self.sequence:
                if 'error' in message:
                    raise ValueError(f"Codex {method}：{sanitize(message['error'].get('message', '请求失败'))}")
                return message['result']
            if notify:
                await notify(message)


@asynccontextmanager
async def connect(cwd=None):
    executable = shutil.which('codex')
    if not executable:
        raise ValueError('后端主机未找到 codex，请安装 CLI 并加入服务进程的 PATH')
    env = command_env()
    if os.environ.get('CODEX_HOME'):
        env['CODEX_HOME'] = os.environ['CODEX_HOME']
    process = await asyncio.create_subprocess_exec(
        executable, 'app-server', cwd=cwd, env=env, start_new_session=True,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        limit=16 * 1024 * 1024)
    server = AppServer(process)
    try:
        await asyncio.wait_for(server.request('initialize', {'clientInfo': {'name': 'yunxiao', 'version': '1.0'}}), 15)
        await server.send({'method': 'initialized'})
        yield server
    finally:
        if process.returncode is None:
            with suppress(ProcessLookupError):
                os.killpg(process.pid, signal.SIGTERM)
            try:
                await asyncio.wait_for(process.wait(), 2)
            except asyncio.TimeoutError:
                with suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGKILL)
                await process.wait()


async def probe():
    async with connect() as server:
        account = await asyncio.wait_for(server.request('account/read', {'refreshToken': False}), 10)
        ready = bool(account.get('account')) or account.get('requiresOpenaiAuth') is False
        return {'ready': ready, 'message': 'Codex 已连接' if ready else 'CLI 已连接，请在后端主机运行 codex login'}


def content(text, images=()):
    return [{'type': 'text', 'text': text}, *({'type': 'image', 'url': url} for url in images)]


async def run_turn(cwd, thread_id, inputs, stream, checkpoint, accepted):
    async with connect(cwd) as server:
        setup = {'cwd': cwd, 'sandbox': 'workspace-write', 'approvalPolicy': 'never'}
        if thread_id:
            result = await server.request('thread/resume', {**setup, 'threadId': thread_id, 'excludeTurns': True})
        else:
            result = await server.request('thread/start', {**setup, 'developerInstructions':
                '你在云效 Bug 专用工作树中处理同一次修复会话。用中文交流，遵守仓库规范。'
                '自行调查和验证，需要用户决定时在对话中询问。只修改此工作树；提交、合并、推送由宿主处理。'})
        current = result['thread']['id']
        if thread_id and current != thread_id:
            raise ValueError('Codex 返回了不同的会话，请检查原 thread')
        await checkpoint(current)
        completed = {}
        active_tools = {}
        last_answer = ''
        async def notify(message):
            nonlocal last_answer
            params = message.get('params', {})
            if params.get('threadId') != current:
                return
            method = message.get('method')
            if method == 'item/agentMessage/delta':
                await stream.content(params['delta'])
            elif method == 'item/started':
                item = params['item']
                name = {'commandExecution': 'run_command', 'fileChange': 'edit_file'}.get(item['type'])
                if name and item['id'] not in active_tools:
                    active_tools[item['id']] = stream.tool_started(name)
            elif method == 'item/completed':
                item = params['item']
                token = active_tools.pop(item['id'], None)
                if token is not None:
                    stream.tool_finished(token)
                if item['type'] == 'agentMessage' and item.get('text'):
                    last_answer = item['text']
                    await stream.say(last_answer)
                    await stream.finish()
                    stream.start('Codex')
                elif item['type'] in ('commandExecution', 'fileChange'):
                    if item['type'] == 'commandExecution':
                        action, detail = 'run_command', item.get('command', '')
                    else:
                        action = 'edit_file'
                        detail = '、'.join(change.get('path', '') for change in item.get('changes', []))
                    await stream.record(f'源码操作 Codex（{action}）：{sanitize(detail)[:1500]}', 'info', None)
            elif method == 'turn/completed':
                completed[params['turn']['id']] = params['turn']
        stream.start('Codex')
        try:
            turn = await server.request('turn/start', {'threadId': current, 'input': inputs}, notify)
            await accepted()
            turn_id = turn['turn']['id']
            while turn_id not in completed:
                await notify(await server.receive())
            result = completed[turn_id]
            if result.get('status') != 'completed':
                raise ValueError((result.get('error') or {}).get('message') or 'Codex 回合中断，可继续原会话')
            return last_answer
        finally:
            for token in active_tools.values():
                stream.tool_finished(token)
            await stream.finish()
