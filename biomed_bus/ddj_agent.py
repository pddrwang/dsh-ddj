#!/usr/bin/env python3.12
"""叮咚鸡后端 · 智能体执行适配器加载。

agent_execution.py 与 dashboard_server.py 同目录，动态装载后以 AGENT 暴露，
供主模块与 runs 域共用（契约校验、执行入口）。
"""

import importlib.util
from pathlib import Path

_SPEC = importlib.util.spec_from_file_location('ddj_agent_execution', Path(__file__).with_name('agent_execution.py'))
AGENT = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(AGENT)
_AGENT_ADAPTER = AGENT
