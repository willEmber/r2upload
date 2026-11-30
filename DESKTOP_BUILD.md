# R2 Upload - 桌面应用构建指南

## 方案一：Tauri（推荐）

Tauri 是一个轻量级的桌面应用框架，生成的应用体积小（约 5-10MB）。

### 前置要求

1. **安装 Rust**
   ```powershell
   # 下载并运行 Rust 安装程序
   winget install Rustlang.Rust.MSVC
   # 或访问 https://rustup.rs/ 下载安装
   ```

2. **安装 Visual Studio Build Tools**
   - 下载 [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
   - 安装时选择 "C++ 桌面开发"

3. **安装 WebView2**
   - Windows 10/11 通常已预装
   - 如未安装，访问 [WebView2 下载页](https://developer.microsoft.com/microsoft-edge/webview2/)

### 构建步骤

```powershell
# 1. 进入项目目录
cd d:\workspace\r2upload

# 2. 安装依赖
npm install

# 3. 开发模式运行（需要先启动后端服务器）
npm run dev          # 终端1：启动后端
npm run tauri:dev    # 终端2：启动 Tauri 开发模式

# 4. 构建生产版本
npm run tauri:build
```

构建完成后，安装包位于：
- `src-tauri/target/release/bundle/msi/` - MSI 安装包
- `src-tauri/target/release/bundle/nsis/` - NSIS 安装包

---

## 安卓客户端 APK 构建指南（Tauri 2 Mobile）

本项目复用 Tauri 2 与浏览器端 R2 SDK（`public/r2-bundle.js`），无需后端服务即可直接编译为 Android APK（最低支持 Android 7.0 / API 24）。

### 方式一：GitHub Actions 自动构建（推荐）

无需在本地配置 Android SDK/NDK，直接运行仓库中的 `.github/workflows/android-apk.yml`：
1. 打开 GitHub 仓库的 **Actions** → **Build Android APK** → 点击 **Run workflow**
2. 选择目标架构（`aarch64` 仅构建主流 64 位手机，体积更小且更快；`all` 构建通用 APK）
3. 等待构建完成后在 **Artifacts** 下载已签名的 `.apk` 安装包

如需配置正式发布签名，在 GitHub 仓库 **Settings → Secrets and variables → Actions** 添加：
- `ANDROID_KEY_BASE64`：`base64 -w 0 upload-keystore.jks` 生成的内容
- `ANDROID_KEY_ALIAS`：密钥别名（如 `upload`）
- `ANDROID_KEY_PASSWORD`：密钥口令
- `ANDROID_STORE_PASSWORD`（可选，默认与 `ANDROID_KEY_PASSWORD` 相同）

### 方式二：本地构建 APK

#### 前置要求

1. **JDK 17**（可使用 Android Studio 自带的 JBR，设置 `JAVA_HOME`）
2. **Android SDK & NDK (Side by side)**（通过 Android Studio SDK Manager 安装，设置 `ANDROID_HOME` 和 `NDK_HOME`）
3. **Rust Android 目标工具链**：
   ```bash
   rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
   ```

#### 环境变量示例

Linux / macOS：
```bash
export JAVA_HOME=/opt/android-studio/jbr
export ANDROID_HOME="$HOME/Android/Sdk"
export NDK_HOME="$ANDROID_HOME/ndk/$(ls -1 $ANDROID_HOME/ndk | sort -V | tail -n 1)"
```

Windows PowerShell：
```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\<ndk-version>"
```

#### 构建命令

```bash
# 1. 安装依赖
npm install

# 2. 首次初始化 Android 工程（自动同步图标、权限与 Gradle 签名配置）
npm run tauri:android:init

# 3. （可选）如需使用自定义正式签名，在 src-tauri/gen/android/keystore.properties 中填入：
#    keyAlias=upload
#    keyPassword=your-password
#    storePassword=your-password
#    storeFile=/path/to/upload-keystore.jks

# 4. 构建 APK
npm run tauri:android:build          # 通用 APK（全架构）
# 或仅构建主流 64 位 ARM 机型（构建更快、体积更小）：
npm run tauri:android:build:arm64
```

构建完成后，已签名的 APK 位于：
- `src-tauri/gen/android/app/build/outputs/apk/universal/release/`（或 `arm64/release/`）

> 提示：若未提供 `keystore.properties`，`scripts/prepare-android.js` 会自动配置 debug 密钥作为兜底签名，确保生成的 APK 可直接安装测试（不会出现"应用未安装"）。

### 配置迁移说明

安装 APK 后，无需手动输入冗长的 Endpoint 与密钥：
- 在桌面端或网页端点击顶栏 **迁移** → **一键导出 JSON 文件 / 一键复制迁移码 / 生成迁移二维码**（支持可选 AES-256-GCM 口令加密）
- 在安卓客户端点击 **导入已有配置** 或顶栏 **迁移 → 导入迁移** 即可秒级恢复全部存储桶配置与偏好设置
- 若原配置在服务端 `.env` 中，也可在电脑终端运行 `npm run export:env-config -- --password <口令>` 生成迁移码后导入手机

---

## 方案二：Electron（备选）

如果需要更成熟的生态或跨平台支持，可以使用 Electron。

### 安装

```powershell
npm install --save-dev electron electron-builder
```

### 创建 Electron 主进程

创建 `electron/main.js`：

```javascript
const { app, BrowserWindow } = require('electron');
const path = require('path');
const { spawn } = require('child_process');

let mainWindow;
let serverProcess;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
    icon: path.join(__dirname, '../public/icon.ico'),
    title: 'R2 Upload Console'
  });

  // 等待服务器启动后加载
  setTimeout(() => {
    mainWindow.loadURL('http://localhost:3000');
  }, 2000);
}

function startServer() {
  serverProcess = spawn('node', ['dist/server.js'], {
    cwd: path.join(__dirname, '..'),
    stdio: 'inherit'
  });
}

app.whenReady().then(() => {
  startServer();
  createWindow();
});

app.on('window-all-closed', () => {
  if (serverProcess) serverProcess.kill();
  if (process.platform !== 'darwin') app.quit();
});
```

### package.json 添加脚本

```json
{
  "main": "electron/main.js",
  "scripts": {
    "electron:dev": "electron .",
    "electron:build": "electron-builder"
  },
  "build": {
    "appId": "com.r2upload.app",
    "productName": "R2 Upload",
    "win": {
      "target": ["nsis", "portable"]
    }
  }
}
```

---

## 方案三：打包为单文件可执行程序

使用 `pkg` 将 Node.js 应用打包为独立可执行文件：

```powershell
# 安装 pkg
npm install -g pkg

# 构建
npm run build
pkg dist/server.js --targets node18-win-x64 --output r2upload.exe
```

然后用户双击运行 `r2upload.exe`，在浏览器访问 `http://localhost:3000`。

---

## 架构说明

由于本应用需要后端服务（与 R2 API 通信），桌面应用有两种架构：

### 架构 A：内嵌后端（推荐）
```
[Tauri/Electron 窗口]
       ↓
[内嵌 Node.js 后端服务器]
       ↓
[Cloudflare R2 API]
```

### 架构 B：纯前端 + Tauri Rust 后端
将 Node.js 后端逻辑用 Rust 重写，直接在 Tauri 中调用。这样可以生成完全独立的单文件应用。

---

## 常见问题

### Q: Tauri 构建失败？
确保已安装：
- Rust (rustc >= 1.70)
- Visual Studio Build Tools (C++ 桌面开发)
- WebView2 Runtime

### Q: 应用启动后白屏？
需要先启动后端服务器，或修改应用启动逻辑自动启动内嵌服务器。

### Q: 如何减小包体积？
- Tauri 已经很小（~5MB）
- Electron 可使用 `electron-builder` 的 ASAR 打包
- 移除不必要的 `node_modules`
