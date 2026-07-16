#!/bin/bash
# Token 用量统计 · 一键启动
# 双击此文件即可启动应用

# 切换到脚本所在目录(处理中文路径和符号链接)
SCRIPT_PATH="$0"
if [ -L "$SCRIPT_PATH" ]; then
  SCRIPT_PATH="$(readlink -f "$SCRIPT_PATH" 2>/dev/null || python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]))' "$SCRIPT_PATH")"
fi
cd "$(dirname "$SCRIPT_PATH")" || {
  osascript -e 'display dialog "无法定位项目目录,请将本文件放在项目根目录下。" with title "启动失败" buttons {"好"} default button 1' 2>/dev/null
  exit 1
}

# 检查 Node.js
if ! command -v node >/dev/null 2>&1; then
  osascript -e 'display dialog "未检测到 Node.js,请先安装:https://nodejs.org" with title "启动失败" buttons {"好"} default button 1' 2>/dev/null
  echo "❌ 未检测到 Node.js"
  read -n 1 -s -r -p "按任意键关闭..."
  exit 1
fi

# 首次运行自动安装依赖
if [ ! -d "node_modules" ] || [ ! -d "node_modules/electron" ]; then
  echo "📦 首次启动,正在安装依赖(约需 1-3 分钟)..."
  export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  npm install --no-audit --no-fund --registry=https://registry.npmmirror.com
  if [ $? -ne 0 ]; then
    osascript -e 'display dialog "依赖安装失败,请检查网络后重试。" with title "启动失败" buttons {"好"} default button 1' 2>/dev/null
    echo "❌ 依赖安装失败"
    read -n 1 -s -r -p "按任意键关闭..."
    exit 1
  fi
fi

echo "🚀 启动 Token 用量统计..."
echo "（应用窗口已打开,关闭此终端窗口将退出应用）"
echo ""

# 启动 Electron,前台运行
npm start

# 应用退出后保持终端可见(便于查看错误)
echo ""
echo "应用已退出。"
read -n 1 -s -r -p "按任意键关闭终端..."
