# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path

backend_dir = Path(SPECPATH).resolve()

a = Analysis(
    [str(backend_dir / "server.py")],
    pathex=[str(backend_dir), str(backend_dir / "vendor")],
    binaries=[],
    datas=[
        (str(backend_dir / "deepseek-acp.yml"), "."),
        (str(backend_dir / "antigravity_worker.py"), "."),
        (str(backend_dir / "vendor" / "codex_mcp"), "vendor/codex_mcp"),
    ],
    hiddenimports=[
        "uvicorn.logging",
        "uvicorn.loops",
        "uvicorn.loops.auto",
        "uvicorn.protocols",
        "uvicorn.protocols.http",
        "uvicorn.protocols.http.auto",
        "uvicorn.protocols.http.h11_impl",
        "uvicorn.protocols.websockets",
        "uvicorn.protocols.websockets.auto",
        "uvicorn.protocols.websockets.websockets_impl",
        "uvicorn.lifespan",
        "uvicorn.lifespan.on",
        "websockets.legacy",
        "websockets.legacy.server",
        "codex_mcp",
        "codex_mcp.client",
        "codex_mcp.discovery",
        "codex_mcp.git_audit",
        "codex_mcp.telemetry",
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "tkinter",
        "matplotlib",
        "numpy",
        "scipy",
        "pandas",
        "PIL",
        "pytest",
        "IPython",
        "notebook",
    ],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="agent-nexus-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="backend",
)
