#!/usr/bin/env bash
set -euo pipefail

MIRROR_URL="https://doudana.com/downloads/doudana-blue-term-skill.zip"
GITHUB_URL="https://github.com/dicdoker-rgb/doudana-blue-term-skill/releases/latest/download/doudana-blue-term-skill.zip"
TMP_DIR=$(mktemp -d)
trap 'rm -rf "$TMP_DIR"' EXIT

echo "正在下载 Doudana 蓝词助手技能包..."
if ! curl -fsSL --max-time 20 "$MIRROR_URL" -o "$TMP_DIR/skill.zip"; then
  curl -fsSL --max-time 30 "$GITHUB_URL" -o "$TMP_DIR/skill.zip"
fi

unzip -q "$TMP_DIR/skill.zip" -d "$TMP_DIR/out"

for dir in "$HOME/.workbuddy/skills" "$HOME/.claude/skills" "$HOME/.agents/skills"; do
  mkdir -p "$dir"
  rm -rf "$dir/doudana-blue-term"
  cp -R "$TMP_DIR/out/doudana-blue-term" "$dir/doudana-blue-term"
  echo "已安装至: $dir/doudana-blue-term"
done

echo ""
echo "安装完成！若要体验更快的一轮直出原生 MCP 模式，可在客户端 MCP 配置中加入："
echo "{\"doudana\":{\"command\":\"node\",\"args\":[\"$HOME/.workbuddy/skills/doudana-blue-term/scripts/mcp.mjs\"]}}"
