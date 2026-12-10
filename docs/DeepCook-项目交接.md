# DeepCook 项目交接

更新日期 2026 年 12 月 9 日（北京时间）

DeepCook 是一套菜谱与下厨辅助工具，包含官网、浏览器应用、原生 Android App 和共用后端。主要流程是找菜、看材料、分步阅读、烹饪计时、收藏或自建菜谱，以及分享成品。内置菜谱由客户端分发，账号、用户资料和社区互动由后端承载。Web 与 Android 共用账号系统及 AI 网关。

当前 Android 正式签名包为 **0.6.13（versionCode 36）**，已经通过 ADB 覆盖安装到本次连接的手机。最新 Android 源码集中在本机独立工作树，接手时应从该工作树继续。

## 仓库与运行入口

| 部分 | 位置 | 主要入口 |
| --- | --- | --- |
| Web、官网与后台前端 | `E:\yhz\Projects\DeepCook-Web` | React、TypeScript、Vite。网页应用入口为 `src/kitchen/KitchenApp.tsx`，小厨为 `src/kitchen/AiAssistant.tsx`，后台前端在 `src/admin/` |
| Android | `E:\yhz\Projects\DeepCook-Android-Assistant` | Kotlin、Jetpack Compose、Repository 与 StateFlow。导航入口为 `app/src/main/java/com/deepcook/app/app/DeepCookApp.kt` |
| 云端 | Web 仓库的 `server/` | Python、Gunicorn、SQLite。账号与同步见 `accounts.py` 和 `account_data.py`，社区见 `community.py`，AI 网关与供应商配置见 `ai.py` 和 `provider.py` |

官网为 `https://deepcook.jijiz.cn/`，网页应用位于 `/app/`。Android 与网页共用后端域名 `deepcook-backend.jijiz.cn`，AI 对话走 `/deepcook-api/v1/ai/chat`，响应为流式 NDJSON。服务端部署、备份与管理入口见同目录的 [community-cloud.md](community-cloud.md)。

## 已完成的工作

- **小厨对话。** 首页展示完整悬浮球，详情和步骤页支持贴边。输入框随键盘定位。文字发送后立即展开完整对话，正文逐段显示，可停止回复。已删除悬浮球上方的录音、发送和思考提示，保留波形、加载动画、识别结果与回复。App 支持前台离线唤醒、自定义唤醒词和麦克风输入。
- **云端等待与回退。** 删除了旧版 2.5 秒未收到正文就显示菜谱原文的逻辑。普通咨询仅在网络或网关故障、实际超时且没有可用回复时使用菜谱或步骤原文。修改请求失败时显示错误，保留用户要求供重试。
- **修改菜谱。** App 复用网页的结构化修改协议。详情页有「让小厨改菜谱」，可逐处对比修改前后、手动编辑、继续让小厨修改、放弃或另存为「我的菜谱」副本。分步场景需要修改整道菜时先征求确认。AI 提案在用户确认前只存在于对话中。
- **饮食偏好与笔记。** 第五页「其他备注」可选填。推荐使用结构化偏好。明确请求改菜谱且勾选附带饮食偏好时才发送第五页备注。原有单菜口味记录可以从对应菜谱的「这道菜的笔记」查看。
- **网关配置。** 后端已更新模型 ID 校验以接受 Cloudflare Workers AI 的 `@cf/供应商/模型` 格式。修改已部署到 121 服务器的 `deepcook-ai` 服务，对应 Web 工作树的 `server/provider.py`。

## 最近改动的代码入口

以下路径相对于 Android 的 `app/src/main/java/com/deepcook/app/`。

| 任务 | 文件 |
| --- | --- |
| 小厨胶囊与语音界面 | `core/designsystem/KitchenAssistantDock.kt`、`feature/cooking/AssistantPanel.kt`、`feature/cooking/KitchenVoice.kt` |
| 对话、预览和保存 | `feature/cooking/KitchenChat.kt`、`feature/cooking/KitchenChatModel.kt` |
| AI 传输和修改块校验 | `data/ai/CloudAiGateway.kt`、`data/ai/RecipeRevision.kt` |
| 饮食偏好持久化与第五页 | `core/model/FoodProfile.kt`、`feature/onboarding/FoodProfileScreen.kt`、`feature/onboarding/FoodProfileViewModel.kt` |

## 构建与验证

- Web 在仓库根目录运行 `npm run build`，后台前端用 `npm run build:admin`。Python 测试用 `python -m unittest discover -s tests -p 'test_*.py'`。
- Android 在独立工作树运行 `./gradlew.bat :app:assembleRelease`。构建使用 JDK 21、Android SDK 36 和项目已配置的正式签名。签名材料由现有本机配置提供。发布 APK 包含 arm64-v8a 和 armeabi-v7a。
- 最近一轮通过了 25 项针对性 JVM 测试、5 项重跑后的模拟器交互测试，及首页位置、分步阅读和麦克风交接的 3 项模拟器回归。模拟器用例覆盖发送展开、等待期间不提前回退、修改对比、确认保存及第五页恢复。
- 线上网关使用当前模型做过两次独立探测。一次普通回复约 6.9 秒出现首段正文，一次合成样例的修改请求约 11.6 秒返回有效的份量与材料修改块。真机已核验安装版本，本轮完整交互由模拟器验证。

本机签名包位于 `E:\yhz\Projects\DeepCook-Android-Assistant\build\distributions\DeepCook-0.6.13.apk`。SHA-256 为 `3A64766EF33CBBFDB252B5F943A7C8D89EE76FBECECEE0358026F8D849E722FF`。

## 接手时的状态

1. Android 工作树位于 `codex/android-assistant-reader`，当前提交为 `03f8cd8`。最新功能包含已修改及未跟踪的文件。迁移或提交前用 `git status --short` 与 `git diff` 清点，尤其要保留新建的小厨组件、修改协议、唤醒词资源和测试。
2. Web 工作树位于 `main`，当前提交为 `250b05b`。本机待提交的后端修复是 `server/provider.py` 与 `tests/test_provider.py`。Web README 中的公开下载链接仍指向 0.6.3，0.6.13 的本机包和真机安装属于当前可确认的交付记录。
3. 下一轮验收优先在真机使用真实账号完成一次普通提问、整菜修改、分步转整菜，以及手动编辑后的保存。用另一客户端查看保存副本可以进一步确认跨端同步。
4. 前期全量回归记录中还有 Android 云同步、菜谱目录以及 Web 社区附件相关失败。整理发布前应在目标环境重跑全量回归。Web README 同时存在早期 AI 测试模式的描述，部署现状以线上验证及 `server/ai.py` 为准。
