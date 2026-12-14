import pytest


@pytest.fixture
async def initialized_bug_db(monkeypatch, tmp_path):
    from src.config import get_settings
    from src.db.database import init_db

    path = tmp_path / 'bugs.db'
    monkeypatch.setattr(get_settings(), 'database_url', f'sqlite+aiosqlite:///{path}')
    await init_db()
    return path


@pytest.fixture(autouse=True)
def disable_external_observability(monkeypatch):
    from src.config import get_settings
    monkeypatch.setattr(get_settings(), 'langfuse_enabled', False)


@pytest.fixture(autouse=True)
def close_scripted_pi_models():
    yield
    from fake_agent import SERVERS
    while SERVERS:
        server = SERVERS.pop()
        server.shutdown()
        server.server_close()


@pytest.fixture(autouse=True)
def isolated_agent_config(monkeypatch, tmp_path):
    from src.api import llm_config
    from src.llm.factory import LLMFactory
    monkeypatch.setattr(llm_config, 'CONFIG_FILE', str(tmp_path / 'llm_config.json'))
    monkeypatch.setattr(LLMFactory, '_config', None)
