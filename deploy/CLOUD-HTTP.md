# 云服务器纯 HTTP 公网 IP 部署指南

本文面向**没有域名、且硬性条件只能通过 `http://<公网IP>[:端口]` 直接访问**的 Linux 云服务器场景（以 Ubuntu 22.04 / 24.04 x86_64 为例）。

> **安全边界提示**：纯 HTTP 在公网上传输均为明文。务必通过同机 Nginx 开启 **Basic Auth 认证 + 来源 IP 白名单**，切勿直接将 `5188` 端口暴露到公网，且不要在纯 HTTP 环境下接入高敏生产凭据。

---

## 1. 服务器配置与软件准备

- **建议规格**：4 核 8 GB 内存以上（本机 Qwen3-1.7B 加载约占 2 GB，AiZynthFinder ONNX 逆合成最多 2 个并发 Python 进程），磁盘剩余 ≥ 15 GB。
- **在云服务器上一次性安装系统依赖、Node.js 22+、`uv` 与 Nginx**：

```bash
# 1) 基础系统库（libgomp1 / libxrender1 / libxext6 供 RDKit、ONNX Runtime 与 node-llama-cpp 使用）
sudo apt-get update
sudo apt-get install -y curl ca-certificates nginx apache2-utils libgomp1 libxrender1 libxext6

# 2) 安装 Node.js 22 LTS（Ubuntu 默认源的 Node 版本过旧，不支持内置 node:sqlite）
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v   # 确认输出 v22.12+ 或更高

# 3) 安装 uv（自动管理 Python 3.12 与 .retro 虚拟环境）
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
uv --version
```

> **若使用国内云服务器**：`uv` 安装 Python 包可先设 `export UV_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple`；npm 可设 `npm config set registry https://registry.npmmirror.com`。

---

## 2. 本地构建打包并上传（推荐：云端免前端编译，省内存防 OOM）

`server/intranet.mjs` 生产运行时**不依赖根目录 `node_modules`**，只需要本地编好的 `dist/`、`server/station-kernel.mjs` 以及 `server/` 下的运行时与模型。

1. **在本地项目根目录先构建并打包**（`server/models/` 约 2.1 GB，连同打包可免去云端重下权重）：

```bash
npm run build

tar --exclude='node_modules' \
    --exclude='server/node_modules' \
    --exclude='server/.retro' \
    --exclude='test-results' \
    --exclude='artifacts' \
    --exclude='.git' \
    -czf synapse-cloud.tar.gz .

# 上传到云服务器
scp synapse-cloud.tar.gz root@<公网IP>:/tmp/
```

2. **在云服务器上创建专用系统用户并解压**：

```bash
sudo id -u synapse >/dev/null 2>&1 || sudo useradd -r -m -s /usr/sbin/nologin synapse
sudo mkdir -p /opt/synapse
sudo tar -xzf /tmp/synapse-cloud.tar.gz -C /opt/synapse
sudo chown -R synapse:synapse /opt/synapse
```

3. **在云服务器上重建 Linux 原生运行环境**（不覆盖已上传的 `server/models/` 权重，只安装 Linux 版二进制依赖并做 SHA-256 校验）：

```bash
cd /opt/synapse

# 确认 uv 在 PATH 中（如用 root 执行，确保 /opt/synapse 归属在最后改回 synapse）
export PATH="$HOME/.local/bin:$PATH"

# 1) 重建 Linux 版 Python 3.12 逆合成与证据虚拟环境（会校验已上传的模型并编译 stock.smi）
npm run retro:setup
npm run retro:verify
npm run evidence:verify

# 2) 安装 Linux 版 node-llama-cpp 预编译包并核验 Qwen3-1.7B 权重 SHA-256
npm run assistant:setup
node server/setup.mjs --verify

# 3) 归还目录权限给 synapse 用户
sudo chown -R synapse:synapse /opt/synapse
```

> **仅当需要在云端重新修改前端源码编译时**，才需在 `/opt/synapse` 执行 `npm ci && npm run build`（Vite 打包 22 MB 化学编辑器瞬时内存较高，建议服务器至少 8 GB 内存或先配 4 GB swap）。

---

## 3. 配置环境变量与 systemd 常驻服务

1. **新建受控环境文件 `/etc/synapse/synapse.env`**（将 `<公网IP>` 替换为你的真实 IP；若 Nginx 监听非 80 端口如 8080，则 `SYNAPSE_ORIGIN` 必须写 `http://<公网IP>:8080`）：

```bash
sudo mkdir -p /etc/synapse
sudo tee /etc/synapse/synapse.env >/dev/null <<'EOF'
# 本机监听端口（仅绑定 127.0.0.1，由同机 Nginx 转发）
SYNAPSE_PORT=5188

# 你的公网访问来源（严禁末尾斜杠或路径；80 端口不写 :80，自定义端口必须带 :端口）
SYNAPSE_ORIGIN=http://<公网IP>

# 显式允许明文 HTTP 来源（默认关闭，仅在确无 HTTPS 时设为 1）
SYNAPSE_ALLOW_INSECURE_HTTP=1

# 如需允许用户在研究助理里切换 DeepSeek 官方公网模型，设为 1；
# 若连接自建/内网兼容模型，请配置 SYNAPSE_LLM_ALLOWED_URLS=https://...
SYNAPSE_LLM_ALLOW_CLOUD=0

# 可选：启用服务器值守时取消下方注释，并将数据目录放在 /opt/synapse 之外（权限 0700）
# SYNAPSE_STATION_ENABLED=1
# SYNAPSE_STATION_DIR=/var/lib/synapse-station
# SYNAPSE_STATION_TOKEN=<至少32位随机独立口令>
EOF
sudo chown root:synapse /etc/synapse/synapse.env
sudo chmod 640 /etc/synapse/synapse.env
```

> 如果启用了值守台（`SYNAPSE_STATION_ENABLED=1`），必须提前创建独立私有数据目录：
> ```bash
> sudo mkdir -p /var/lib/synapse-station
> sudo chown synapse:synapse /var/lib/synapse-station
> sudo chmod 700 /var/lib/synapse-station
> ```

2. **安装并启动 systemd 服务**：

```bash
# 核对 node 绝对路径（通常为 /usr/bin/node；若不是，替换下方 ExecStart）
which node

sudo cp /opt/synapse/deploy/synapse.service.example /etc/systemd/system/synapse.service
sudo systemctl daemon-reload
sudo systemctl enable --now synapse
sudo journalctl -u synapse -n 30 --no-pager
```

看到日志输出 `Synapse · 离线工作台 http://<公网IP>` 以及明文 HTTP 安全警告，即说明后端启动成功。

---

## 4. 配置同机 Nginx 反向代理与防火墙

1. **创建访问密码文件**（防公网白嫖 CPU / 大模型）：
   ```bash
   sudo htpasswd -c /etc/nginx/.synapse_htpasswd admin
   ```
2. **启用 Nginx 站点配置**（将 `<PUBLIC_IP>` 替换为你的真实公网 IP）：
   ```bash
   sudo cp /opt/synapse/deploy/nginx-synapse-http.conf.example /etc/nginx/sites-available/synapse
   sudo sed -i 's/<PUBLIC_IP>/你的公网IP/g' /etc/nginx/sites-available/synapse
   sudo ln -sf /etc/nginx/sites-available/synapse /etc/nginx/sites-enabled/synapse
   sudo rm -f /etc/nginx/sites-enabled/default
   sudo nginx -t && sudo systemctl reload nginx
   ```
3. **云服务器安全组 / 防火墙**：
   - 仅放行 `80/tcp`（或你自定义的 Nginx 端口），强烈建议同时限制允许访问的源 IP 段。
   - **禁止放行 `5188/tcp`**。

---

## 5. 上线后自检清单与纯 HTTP 已知边界

浏览器打开 `http://<公网IP>`，按以下清单逐项核对：
- [ ] 弹出 Nginx Basic Auth，登录后正常进入主界面；DevTools Network 中 `ChemicalEditor-*.js` 返回 `Content-Encoding: gzip`（传输约 6.9 MB）。
- [ ] 在「分子设计」输入 `CC(=O)Oc1ccccc1C(=O)O` 并点击「复制 SMILES」，无报错且复制成功。
- [ ] 点击「本机模型 → 开始逆合成推理」，`POST /__synapse/retro` 返回 `200` 并展示路线图与逐步证据。
- [ ] 打开「研究助理」发起问答，`POST /__synapse/assistant` 流式返回正常。
- [ ] 如开启值守台（`/#space/station`），登录口令后刷新页面保持登录态。

**纯 HTTP 已知浏览器级限制**：
- **模型池「加密保存到此设备」保险箱不可用**：浏览器在非 HTTPS 的公网 IP 下强制禁用 `window.crypto.subtle`，模型池连接仅在当前会话生效，刷新或重开浏览器需重新配置。
- **数据存储在浏览器本地**：推理历史、草稿与自主发现资料保存在访问者当前浏览器的 `localStorage` / `IndexedDB` 中，变更访问 IP 或端口前请先导出备份。
