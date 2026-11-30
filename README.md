# R2 Upload

[English](README_EN.md) | 中文

Cloudflare R2 文件上传与对象存储管理工具，提供 **网页端** 和 **桌面 GUI 客户端** 两种使用方式。

- **网页端**：通过后端服务器生成预签名 URL，浏览器直传 R2，R2 凭证安全保存在服务端
- **桌面端**：基于 Tauri 2 的独立客户端，无需后端服务器，直接与 R2 通信，支持多存储桶配置切换

![R2 Upload](r2upload.png)

## 功能特性

- **高效上传**：支持拖拽文件与文件夹、`Ctrl+V` 剪贴板粘贴图片、多并发上传、实时速度与 ETA、上传取消与失败重试
- **临时上传模式**：支持一键开启临时外链分享（1 天 / 7 天 / 30 天档位 + 15m~24h 限时下载链 + 传完自动复制链接），自动隔离至 `_tmp/` 并禁长缓存，提供「清理已到期 / 清空临时区 / 转为永久」及 R2 云端 Lifecycle 自动清理同步
- **图片优化**：可选客户端上传前压缩、转 WebP/JPEG 与尺寸限制
- **目录与视图管理**：支持目录面包屑浏览 / 扁平列表切换、表格视图 / 图片画廊视图切换、类型筛选与排序
- **完整对象操作**：内置图片/音视频/PDF/文本预览与 Head 元数据查看、重命名、批量移动/复制/删除
- **灵活分享**：支持 URL / Markdown / HTML / BBCode 一键复制，私有桶支持生成带有效期的临时预签名下载与分享链接
- **多配置与主题**：桌面端支持多存储桶 Profile 管理与配置导入/导出；内置浅色/深色/跟随系统主题实时切换与本地上传历史

---

## 桌面 GUI 客户端

### 下载安装

从 [Releases](https://github.com/willEmber/r2upload/releases) 下载最新版本：

- **Windows**：`R2 Upload_x.x.x_x64-setup.exe` (NSIS 安装程序) 或 `R2 Upload_x.x.x_x64_en-US.msi`

### 配置使用

1. 启动应用后，点击右上角 **设置** 按钮
2. 填写 R2 存储配置（可新建多个配置并在顶栏快速切换）：

| 配置项 | 说明 | 示例 |
|--------|------|------|
| R2 Endpoint | Cloudflare R2 S3 API 端点 | `https://xxxx.r2.cloudflarestorage.com` |
| Access Key ID | R2 API 访问密钥 ID | `3bc38007e210...` |
| Secret Access Key | R2 API 访问密钥 | `e6f361dd9945...` |
| 存储桶名称 | R2 Bucket 名称 | `my-bucket` |
| 公开访问基础 URL | 可选，绑定自定义域名后用于生成公开链接 | `https://res.example.com` |

3. **开启 R2 存储桶 CORS 策略**（桌面端直连与浏览器预签名直传均需在 Cloudflare R2 Bucket -> Settings -> CORS Policy 中配置）：

```json
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "PUT", "POST", "DELETE", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

### 从源码构建

需要安装 [Rust](https://rustup.rs/) 和 [Node.js 18+](https://nodejs.org/)：

```bash
# 安装依赖
npm install

# 构建桌面应用
npm run tauri:build

# 输出位置
# src-tauri/target/release/r2-upload.exe
# src-tauri/target/release/bundle/nsis/R2 Upload_x.x.x_x64-setup.exe
```

---

## 网页端

网页端由后端服务器保管 R2 凭证，支持可选的 `AUTH_TOKEN` 访问保护。

### 快速开始

```bash
# 1. 克隆仓库
git clone https://github.com/willEmber/r2upload.git
cd r2upload

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env 填写 R2 凭证

# 3. 安装依赖并启动
npm install
npm run dev

# 4. 打开浏览器访问
# http://localhost:3000
```

### 环境变量配置

编辑 `.env` 文件：

```dotenv
# R2 存储配置（必填）
R2_ENDPOINT=https://xxxx.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=your-access-key-id
R2_SECRET_ACCESS_KEY=your-secret-access-key
R2_BUCKET=your-bucket-name

# 可选配置
PUBLIC_BASE_URL=https://res.example.com  # 公开访问 URL
UPLOAD_ENV=dev                           # 上传路径前缀
TEMP_PREFIX=_tmp                         # 临时模式存储根目录前缀
PORT=3000                                # 服务端口
ALLOW_ORIGINS=*                          # CORS 允许的源
KEY_STRATEGY=hash                        # 命名策略: hash 或 original
PRESIGN_EXPIRES_IN=300                   # 预签名上传链接有效期（秒）
AUTH_TOKEN=                              # 可选：开启网页端接口访问令牌保护
MAX_UPLOAD_SIZE_MB=                      # 可选：限制单文件最大上传体积 (MB)
ALLOW_HEADER_CREDENTIALS=false           # 可选：是否允许通过 X-R2-* 请求头覆盖凭证
```

### 生产部署

**直接部署：**

```bash
npm run build
npm start
```

**Docker 部署：**

```bash
# 构建镜像（多阶段构建，仅含生产依赖）
docker build -t r2upload .

# 运行容器
docker run --env-file .env -p 3000:3000 r2upload

# 或使用 docker-compose
docker compose up --build
```

### API 接口

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查与只读运行配置 |
| POST | `/api/sign-upload` | 获取预签名上传 URL |
| GET | `/api/objects` | 列出对象（支持 `prefix`、`delimiter`、`maxKeys`、`continuationToken`） |
| GET | `/api/objects/head?key=...` | 获取对象元数据（兼容 `/api/objects/<key>/head`） |
| POST | `/api/objects/presign-get` | 生成临时预签名下载 / 分享链接 |
| POST | `/api/objects/rename` | 重命名 / 移动单个对象 |
| POST | `/api/objects/batch` | 批量删除 / 移动 / 复制对象 |
| DELETE | `/api/objects?key=...` | 删除对象（兼容 `/api/objects/<key>`） |
| GET | `/api/temp/summary` | 获取临时区文件数量、体积与已到期统计 |
| POST | `/api/temp/cleanup` | 一键清理已到期临时文件或清空临时区 |
| GET / POST | `/api/temp/lifecycle` | 检测或合并同步 R2 Bucket 云端自动过期 Lifecycle 规则 |

---

## 安全注意事项

### 桌面端

- R2 凭证保存在本地应用存储中，仅在本机直接访问 R2
- 切勿在公共电脑上保存凭证或泄露导出的配置文件
- 建议为桌面端创建仅限特定 Bucket 的最小权限 API Token

### 网页端

- **永远不要提交 `.env` 文件**，已在 `.gitignore` 中排除
- 公网部署请配置 `AUTH_TOKEN` 并限制 `ALLOW_ORIGINS`（避免使用 `*`）
- 保持 `ALLOW_HEADER_CREDENTIALS=false`（默认关闭），避免代理任意端点

---

## 项目结构

```text
r2upload/
├── public/                 # 前端静态文件
│   ├── index.html          # 网页版入口
│   ├── desktop.html        # 桌面版入口
│   ├── app-core.js         # 统一前端核心逻辑与 UI 交互
│   ├── app.js              # 网页版 HTTP API 适配器
│   ├── app-standalone.js   # 桌面版直连 R2 适配器
│   └── style.css           # 样式系统
├── src/                    # 后端与浏览器 R2 源码
│   ├── server.ts           # Express 服务器
│   ├── r2.ts               # R2 操作封装
│   ├── config.ts           # 配置加载
│   ├── browser/            # 浏览器端 R2 客户端（esbuild 打包）
│   └── utils/              # 路径编码与密钥生成工具
├── src-tauri/              # Tauri 2 桌面应用
├── scripts/                # 构建脚本
├── Dockerfile              # 多阶段 Docker 构建
└── docker-compose.yml      # Docker Compose
```

## 技术栈

- **后端**：Node.js + TypeScript + Express + Zod
- **前端**：Vanilla JS + 现代 CSS 变量设计系统（零外部字体依赖）
- **桌面端**：Tauri 2.x + Rust
- **存储**：Cloudflare R2 (S3 兼容 API) + AWS SDK v3

## License

MIT
