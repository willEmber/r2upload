# R2 Upload

[English](README_EN.md) | 中文

Cloudflare R2 文件上传与对象存储管理工具，提供 **网页端**、**桌面 GUI 客户端** 和 **安卓客户端 APK** 三种使用方式。

- **网页端**：通过后端服务器生成预签名 URL，浏览器直传 R2，R2 凭证安全保存在服务端
- **桌面端**：基于 Tauri 2 的独立客户端，无需后端服务器，直接与 R2 通信，支持多存储桶配置切换
- **安卓端 (APK)**：基于 Tauri 2 Mobile 的原生打包客户端，适配移动端触控与安全区，直连 R2，与桌面端共享完整功能与配置格式

![R2 Upload](r2upload.png)

## 功能特性

- **高效上传**：支持拖拽文件与文件夹、`Ctrl+V` 剪贴板粘贴图片、多并发上传、实时速度与 ETA、上传取消与失败重试
- **临时上传模式**：支持一键开启临时外链分享（1 天 / 7 天 / 30 天档位 + 15m~24h 限时下载链 + 传完自动复制链接），自动隔离至 `_tmp/` 并禁长缓存，提供「清理已到期 / 清空临时区 / 转为永久」及 R2 云端 Lifecycle 自动清理同步
- **图片优化**：可选客户端上传前压缩、转 WebP/JPEG 与尺寸限制
- **目录与视图管理**：支持目录面包屑浏览 / 扁平列表切换、表格视图 / 图片画廊视图切换、类型筛选与排序
- **完整对象操作**：内置图片/音视频/PDF/文本预览与 Head 元数据查看、重命名、批量移动/复制/删除
- **灵活分享**：支持 URL / Markdown / HTML / BBCode 一键复制，私有桶支持生成带有效期的临时预签名下载与分享链接
- **多配置、一键导出与跨端迁移**：支持多存储桶 Profile 管理，提供顶栏一键 **迁移** 入口，支持 **JSON 配置文件导出**、**紧凑迁移码 (`R2CFG2:`) 一键复制**、**本地离线二维码生成**、**可选 PBKDF2 + AES-256-GCM 口令加密** 及系统分享，方便在桌面端、安卓 APK 与网页端之间秒级迁移；内置浅色/深色/跟随系统主题实时切换与本地上传历史

---

## 桌面与安卓客户端 (Desktop / Android APK)

### 下载安装

从 [Releases](https://github.com/willEmber/r2upload/releases) 或 GitHub Actions 构建产物下载最新版本：

- **Windows**：`R2 Upload_x.x.x_x64-setup.exe` (NSIS 安装程序) 或 `R2 Upload_x.x.x_x64_en-US.msi`
- **Android**：`r2-upload-vx.x.x-app-universal-release.apk`（支持 Android 7.0 / API 24 及以上）

### 配置一键导出与跨设备迁移

在任意一端配置完成后，可通过顶栏 **迁移** 按钮（或 **设置 → 一键导出 / 迁移**）快速同步到新设备（例如从 Windows 桌面端迁移到安卓手机）：

1. **一键导出 JSON 文件**：导出全部存储桶配置及偏好设置（客户端自动写入本机 Downloads/Documents 目录，支持系统分享）
2. **一键复制迁移码**：生成单行 `R2CFG2:...` 字符串（填写加密口令时为 `R2CFG2E:...` AES-256-GCM 密文），发到手机后点「导入迁移 → 从剪贴板粘贴」即可恢复
3. **离线二维码迁移**：100% 本地离线生成二维码，手机扫码复制内容后粘贴导入（支持可选合并或覆盖模式）
4. **从服务端 `.env` 导出到客户端**：在本机运行 `npm run export:env-config -- --password <口令> --out r2upload-config.json`，即可把网页端 `.env` 配置安全导出并导入安卓/桌面客户端

### 构建安卓 APK

#### 方式一：GitHub Actions 云端自动构建（推荐，无需本地安装 Android SDK）

仓库内置 `.github/workflows/android-apk.yml`：
- 在 GitHub 仓库 **Actions → Build Android APK → Run workflow** 点击手动触发，即可下载已签名的 `.apk` 产物（推送 `v*` 标签时会自动附带到 Release）。
- 如需使用自己的正式签名密钥，可在仓库 Secrets 中配置：`ANDROID_KEY_BASE64`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`（可选 `ANDROID_STORE_PASSWORD`）；未配置时自动使用 debug 密钥签名以确保可直接安装体验。

#### 方式二：本地从源码构建 APK

需安装 [Node.js 18+](https://nodejs.org/)、[Rust](https://rustup.rs/)、JDK 17、Android SDK & NDK（详细步骤见 [DESKTOP_BUILD.md](DESKTOP_BUILD.md)）：

```bash
# 1. 添加 Android Rust 编译目标
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android

# 2. 安装依赖并初始化 Android 工程（首次运行）
npm install
npm run tauri:android:init

# 3. 构建通用 APK（或使用 tauri:android:build:arm64 仅构建主流 arm64 机型，速度更快）
npm run tauri:android:build

# 输出位置
# src-tauri/gen/android/app/build/outputs/apk/universal/release/
```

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
├── .github/workflows/      # GitHub Actions (含 Android APK 自动构建)
├── public/                 # 前端静态文件
│   ├── index.html          # 网页版入口
│   ├── desktop.html        # 桌面端 & 安卓端共用入口
│   ├── app-core.js         # 统一前端核心逻辑与 UI 交互
│   ├── config-migration.js # 配置一键导出/加密/迁移编解码器
│   ├── qrcode-lite.js      # 零依赖离线二维码生成器
│   ├── app.js              # 网页版 HTTP API 适配器
│   ├── app-standalone.js   # 桌面/安卓直连 R2 适配器
│   └── style.css           # 样式系统（含移动端适配）
├── src/                    # 后端与浏览器 R2 源码
│   ├── server.ts           # Express 服务器
│   ├── r2.ts               # R2 操作封装
│   ├── config.ts           # 配置加载
│   ├── browser/            # 浏览器端 R2 客户端（esbuild 打包）
│   └── utils/              # 路径编码与密钥生成工具
├── src-tauri/              # Tauri 2 桌面 & 安卓应用
├── scripts/                # 构建、Android 准备与 .env 导出脚本
├── Dockerfile              # 多阶段 Docker 构建
└── docker-compose.yml      # Docker Compose
```

## 技术栈

- **后端**：Node.js + TypeScript + Express + Zod
- **前端**：Vanilla JS + 现代 CSS 变量设计系统（零外部字体依赖）
- **桌面 & 安卓端**：Tauri 2.x + Rust + WebView
- **存储**：Cloudflare R2 (S3 兼容 API) + AWS SDK v3

## License

MIT
