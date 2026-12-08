import type { WorkflowConfig } from "./workflow-driver"

// One-based operation indices refer to the generated source checkpoints. Checkpoint zero
// is the starting screen, not an extra operation that the viewer has to step through.
type Plan = [first: number, title: string][]
const conversation: Plan = [
  [1, "发送首条任务"],
  [4, "继续追问"],
  [7, "核对两轮回复"]
]
const registration: Plan = [
  [1, "进入注册页"],
  [2, "填写注册资料"],
  [5, "提交注册申请"]
]
const password: Plan = [
  [1, "切换登录方式"],
  [2, "填写账号与密码"],
  [4, "提交登录信息"]
]
const editJson: Plan = [
  [1, "打开模型列表编辑器"],
  [3, "修改模型配置"],
  [5, "检查预览结果"]
]
const plans: Record<string, Plan> = {
  "account-code": [
    [1, "获取邮箱验证码"],
    [3, "填写验证码"],
    [4, "登录并进入主界面"]
  ],
  "account-invalidemail": [
    [1, "检查邮箱格式"],
    [3, "修正邮箱并重新发送"]
  ],
  "account-register": registration,
  "account-password": password,
  "login-states-registering": registration,
  "login-states-weakpassword": registration,
  "login-states-registered": [
    [1, "进入注册页"],
    [2, "检查邮箱是否已注册"]
  ],
  "login-states-passwordsigningin": password,
  "login-states-wrongpassword": password,
  "chat-send": conversation,
  "chat-quickchat": conversation,
  "chat-configureprovider": [
    [1, "进入账户设置"],
    [3, "查看模型登录选项"]
  ],
  "chat-floating": [
    [1, "转到浮窗聊天"],
    [2, "返回聊天主窗"]
  ],
  "chat-transferdraft": [
    [1, "准备未发送的草稿"],
    [2, "将草稿带入浮窗"],
    [3, "返回主窗核对草稿"]
  ],
  "chat-model": [
    [1, "更换对话模型"],
    [3, "调整推理强度"]
  ],
  "chat-rename": [
    [1, "打开重命名窗口"],
    [3, "修改并保存聊天名称"]
  ],
  "chat-searchchat": [
    [1, "打开聊天查找栏"],
    [3, "查找并定位消息"]
  ],
  "chat-senderror": [
    [1, "发起对话"],
    [3, "查看模型繁忙提示"]
  ],
  "chat-switchproject": [
    [1, "切换目标项目"],
    [3, "发起项目对话"],
    [5, "核对新聊天的归属"]
  ],
  "file-operations-delete": [
    [1, "发起文件删除"],
    [3, "确认删除文件"]
  ],
  "file-operations-newfolder": [
    [1, "打开新建文件夹窗口"],
    [2, "命名并创建文件夹"]
  ],
  "file-operations-rename": [
    [1, "进入文件名编辑状态"],
    [3, "保存新文件名"]
  ],
  "file-operations-saveretry": [
    [1, "修改文件并尝试保存"],
    [3, "重新保存并核对结果"]
  ],
  "files-states-crossprojectmove": [
    [1, "打开文件移动菜单"],
    [3, "选择目标项目"],
    [4, "核对跨库移动提示"]
  ],
  "files-states-deletedialog": [
    [1, "发起文件删除"],
    [3, "核对删除对象"]
  ],
  "files-states-movedialog": [
    [1, "打开文件移动菜单"],
    [3, "查看可选的目标文件夹"]
  ],
  "files-states-unsaveddialog": [
    [1, "关闭有改动的文件"],
    [3, "查看未保存提示"]
  ],
  "files-dirtycancel": [
    [1, "编辑并关闭文件"],
    [4, "取消关闭并保留编辑"]
  ],
  "files-dirtydiscard": [
    [1, "编辑并关闭文件"],
    [4, "放弃本次修改"]
  ],
  "files-dirtysave": [
    [1, "编辑文件内容"],
    [2, "关闭未保存的文件"],
    [4, "保存更改并关闭"]
  ],
  "files-newfile": [
    [1, "打开新建文件窗口"],
    [2, "命名并创建文件"]
  ],
  "input-recovery-filemention": [
    [1, "引用项目文件"],
    [3, "发送并核对回复"]
  ],
  "input-recovery-globalforms": [
    [1, "关闭当前弹窗"],
    [2, "填写并提交表单"]
  ],
  "input-recovery-prediction": [
    [1, "采纳输入建议"],
    [3, "发送并核对回复"]
  ],
  "input-recovery-textattachmentretry": [
    [1, "粘贴长文本"],
    [3, "重新创建附件"],
    [4, "发送附件并核对回复"]
  ],
  "plugins-install": [
    [1, "查看插件详情"],
    [2, "安装所选插件"]
  ],
  "plugins-uninstall": [
    [1, "查看已安装的插件"],
    [2, "移除所选插件"]
  ],
  "plugins-toggle": [
    [1, "查看已安装的插件"],
    [2, "停用并重新启用插件"]
  ],
  "plugins-skilltoggle": [
    [1, "查看技能详情"],
    [3, "调整技能启用状态"]
  ],
  "plugin-recovery-install": [
    [1, "尝试安装插件"],
    [3, "重新安装插件"]
  ],
  "plugin-recovery-toggle": [
    [1, "尝试停用插件"],
    [3, "重新停用插件"]
  ],
  "plugin-recovery-uninstall": [
    [1, "尝试卸载插件"],
    [3, "重新卸载插件"]
  ],
  "provider-states-states-jsonduplicate": editJson,
  "provider-states-states-jsoninvalid": editJson,
  "requests-question": [
    [1, "选择范围并补充说明"],
    [3, "提交回答"]
  ],
  "settings-provider": [
    [1, "保存供应商密钥"],
    [3, "验证模型连接"]
  ],
  "settings-sections": [
    [1, "通用与界面偏好"],
    [4, "账户与模型服务"],
    [7, "电脑操作与扩展"],
    [9, "云盘与版本信息"]
  ]
}

const messages = [
  "将光标放入消息输入框",
  "输入「请整理今天的交付清单」",
  "点击「发送」，等待第一轮回复",
  "在第一轮回复下方选中输入框",
  "输入「请补充文件预览的验证记录」",
  "点击「发送」继续对话",
  "检查第二轮回复是否已显示"
]
const instructions: Record<string, string[]> = {
  "files-cancelnewfile": [
    "点击「新建文件」打开命名窗口",
    "选择「取消」退出创建",
    "检查命名窗口是否关闭，文件树中应没有新增文件"
  ],
  "files-close": ["点击工作区右上角的「关闭工作区」", "查看返回聊天后的布局"],
  "files-savetext": ["在 notes.txt 中添加「文件预览已验证」", "按 ⌘S 保存更改", "核对编辑器中保留的文本"],
  "files-maximize": ["点击「最大化」展开工作区", "点击「还原」退出最大化", "检查工作区是否恢复原来的宽度"],
  "files-dirtydiscard": [
    "修改 notes.txt，先不保存",
    "选中 notes.txt 标签",
    "按 Delete 尝试关闭文件",
    "选择「放弃」关闭文件",
    "确认文件标签已关闭，本次修改未保存"
  ],
  "files-states-newfiledialog": ["点击文件树中的「新建文件」", "查看新建文件窗口中的名称输入框"],
  "files-states-deletedialog": [
    "在文件树中右键点击 notes.txt",
    "选择「删除」打开确认框",
    "核对文件名和删除提示，先不确认删除"
  ],
  "files-states-movedialog": [
    "在文件树中右键点击 notes.txt",
    "从快捷菜单中选择「移动到…」",
    "查看可选文件夹及当前目标路径"
  ],
  "file-operations-delete": ["在文件树中右键点击 notes.txt", "从快捷菜单中选择「删除」", "在确认框中点击「删除」"],
  "drive-create": ["点击「新建」，查看可创建的项目类型"],
  "drive-manage": ["在「产品资料库」一行打开更多操作菜单"],
  "drive-open": ["选择「品牌网站」，查看资料库内容"],
  "drive-surfaces-states-failed": ["点击「沉淀为知识」开始归纳", "查看失败原因和重试入口"],
  "vibemon-draw": ["点击「Pull once」抽取一次", "查看本次抽到的伙伴"],
  "vibemon-drawmulti": ["点击「Pull ten times」进行十连抽"],
  "vibemon-album": ["点击「Album」，查看已收集的伙伴"],
  "vibemon-wish": ["点击「Wish」，查看可抽取的伙伴"],
  "settings-theme": ["选择「深色」，观察界面配色变化", "切回「浅色」，核对主题已恢复"],
  "settings-editor": ["切换「自动换行」，查看开关状态是否改变"],
  "settings-computerpermission": ["在「辅助功能」一栏点击「申请系统权限」"],
  "settings-provider": ["在供应商设置中填写演示用 API 密钥", "点击「保存」应用配置", "点击「测试连接」，查看连接状态"],
  "plugins-search": ["在插件搜索框中输入 no-match-937，检查空结果提示", "清空搜索词，确认 Documents 重新出现"],
  "plugins-uninstall": ["在已安装列表中打开 Spreadsheets", "点击详情页的「卸载」，核对插件状态"],
  "plugins-upgrade": ["点击「升级」，查看插件目录更新结果"],
  "plugins-extensioninstall": ["点击「从本地目录安装」，查看新扩展「交付助手」"],
  "archive-deleteone": ["在目标聊天右侧点击「删除」", "核对聊天信息后选择「永久删除」"],
  "archive-deleteall": ["点击「全部删除」打开批量确认框", "确认范围后点击「永久删除」"],
  "archive-filter": ["展开「聊天类型」筛选菜单", "选择「项目聊天」，检查列表范围"],
  "archive-canceldelete": ["点击「全部删除」查看确认提示", "点击「取消」，保留原有归档"],
  "archive-restore": ["点击目标聊天旁的「取消归档」，将它移回聊天列表"],
  "requests-allow": ["选择「允许本次操作」，仅授权当前请求"],
  "requests-always": ["确认请求范围后选择「始终允许」"],
  "requests-reject": ["选择「拒绝」，检查本次操作已取消"],
  "requests-formaccept": ["在范围选项中选择「全部页面」", "点击「提交」发送选择结果"],
  "chat-details-states-warning": ["悬停在 Token 用量上", "查看已用比例和上下文容量预警"],
  "chat-details-states-full": ["悬停在 Token 用量上", "查看上下文窗口已满的提示"],
  "chat-configureprovider": [
    "点击侧栏底部的账户名",
    "在账户菜单中选择「设置」",
    "选择「大模型」，查看当前账号的登录状态"
  ],
  "account-code": [
    "填写接收验证码的邮箱地址",
    "点击「发送验证码」，留意重新发送倒计时",
    "填写邮件中的六位验证码",
    "点击「登录」，检查是否进入新聊天页面"
  ],
  "account-register": [
    "选择「注册」标签，打开注册表单",
    "填写用于注册的邮箱地址",
    "填入邮箱收到的验证码",
    "设置登录密码",
    "点击「注册」提交表单"
  ],
  "account-invalidemail": [
    "输入格式不完整的邮箱地址",
    "点击「发送验证码」，查看格式提示",
    "清除原来的邮箱地址",
    "重新填写有效的邮箱地址",
    "再次点击「发送验证码」，检查倒计时"
  ],
  "chat-send": messages,
  "chat-quickchat": messages,
  "chat-model": [
    "点击当前模型 GPT-6.1-Sol，展开模型列表",
    "选择 GPT-6-Astra",
    "重新打开当前模型的设置",
    "按 → 提高推理强度",
    "按 Esc 关闭菜单，核对推理强度是否为「高」"
  ],
  "chat-rename": [
    "打开聊天标题旁的「更多操作」",
    "选择「重命名」",
    "清除原聊天名称",
    "输入「产品交付复核」",
    "点击「重命名」保存新名称"
  ],
  "chat-searchchat": [
    "打开聊天标题旁的「更多操作」",
    "选择「查找」",
    "在查找栏输入「模块 12」",
    "核对聊天中高亮的匹配内容"
  ],
  "chat-switchproject": [
    "展开当前项目「产品工作台」",
    "在项目列表中选择「品牌网站」",
    "输入「整理品牌网站的交付清单」",
    "点击「发送」创建聊天",
    "检查新聊天是否归在「品牌网站」下"
  ],
  "chat-senderror": ["输入「检查项目页面」", "点击「发送」提交任务", "查看模型繁忙时显示的错误信息"],
  "chat-transferdraft": [
    "输入「尚未发送的项目任务」，先不发送",
    "点击「打开聊天浮窗」",
    "在浮窗中展开「更多操作」",
    "点击「回到聊天主窗」，核对草稿内容"
  ],
  "files-states-crossprojectmove": [
    "在文件树中右键点击 notes.txt",
    "在快捷菜单中选择「移动到…」",
    "在目标列表中选择「品牌网站」",
    "核对目标路径并阅读跨库移动提醒，先不执行移动"
  ],
  "file-operations-rename": [
    "在文件树中右键点击 notes.txt",
    "选择「重命名」进入行内编辑",
    "清除原文件名",
    "输入 review.txt 并按 Enter 确认"
  ],
  "file-operations-newfolder": [
    "点击文件树上的「新建文件夹」",
    "清除默认名称",
    "输入文件夹名 reviews",
    "点击「确认」，检查文件夹是否出现"
  ],
  "files-newfile": ["点击文件树上的「新建文件」", "清除默认文件名", "输入文件名 review.txt", "点击「确认」创建文件"],
  "files-dirtysave": [
    "在编辑器中添加「待保存的交付记录」",
    "选中 notes.txt 文件标签",
    "按 Delete 关闭标签，查看未保存提示",
    "在确认框中选择「保存」",
    "检查文件标签是否关闭，修改是否保留"
  ],
  "files-markdown": ["点击「源码」切换显示方式", "核对预览内容对应的 Markdown 源码"],
  "files-states-unsaveddialog": [
    "选中有未保存修改的 notes.txt 标签",
    "按 Delete 尝试关闭文件",
    "查看「保存」「放弃」和「取消」三个选项"
  ],
  "file-operations-saveretry": [
    "修改项目文本内容",
    "按 ⌘S 保存，查看失败提示",
    "再次按 ⌘S 重试保存",
    "确认修改已成功保存"
  ],
  "plugins-install": ["在插件市场中选择 Documents，查看插件说明", "点击详情页的「安装」，核对安装状态"],
  "plugins-toggle": ["从已安装列表打开 Spreadsheets", "关闭插件开关，检查停用状态", "重新打开插件开关"],
  "plugins-extensionenable": ["打开「资料助手」开关", "再次点击开关，停用「资料助手」"],
  "plugins-skilltoggle": ["进入「技能」列表", "打开 project-review 的技能详情", "点击技能开关切换启用状态"],
  "settings-computer": ["打开「操作电脑」开关", "再次点击开关，关闭电脑操作权限"],
  "settings-sections": [
    "进入「通用」，查看基础偏好",
    "进入「外观」，查看主题选项",
    "进入「编辑器」，查看文本显示设置",
    "进入「账户」，查看登录信息",
    "进入「大模型」，查看供应商配置",
    "进入「语音」，查看语音输入设置",
    "进入「操作电脑」，查看授权状态",
    "进入「扩展」，查看扩展管理选项",
    "进入「云盘」，查看同步设置",
    "进入「关于」，核对客户端与引擎版本"
  ],
  "requests-question": [
    "选择「全部页面与流程」",
    "在补充说明中填写「本周五前交付」",
    "点击「提交」发送回答",
    "检查问题是否已提交"
  ],
  "input-recovery-prediction": [
    "选中有输入建议的消息框",
    "按 Tab 采纳输入建议",
    "点击「发送」",
    "查看交付清单更新回复"
  ],
  "input-recovery-textattachmentretry": [
    "选中消息输入框",
    "粘贴长文本，查看附件创建失败提示",
    "点击「重试创建文本附件」，检查字符数",
    "点击「发送」提交附件",
    "查看交付清单更新回复"
  ],
  "input-recovery-filemention": [
    "在消息框输入 @README",
    "从候选列表选中 README.md",
    "点击「发送」提交文件引用",
    "查看交付清单更新回复"
  ],
  "vibemon-equip": ["点击 Vibémon 头像，打开伙伴选择面板"],
  "vibemon-reply-send": ["在快捷回复框输入「请更新交付清单」", "点击「发送」", "核对伙伴返回的更新结果"]
}

export function chaptersFor(config: WorkflowConfig, title: string) {
  const id = config.id.replace(/^workflow-/, "")
  const plan = plans[id] ?? [[1, title]]
  return plan.map(([start, name], index) => {
    const end = (plan[index + 1]?.[0] ?? config.labels.length) - 1
    const preview = config.labels[start]?.startsWith("完成 · ") ? start : start - 1
    return { start, end, name, preview, index }
  })
}

export function instructionFor(config: WorkflowConfig, step: number) {
  const id = config.id.replace(/^workflow-/, "")
  const [verb, ...parts] = config.labels[step].split(" · ")
  const target = parts.join(" · ").replace("notestxt", "notes.txt")
  const special: Record<string, [string, string]> = {
    pointer: ["右键", "在文件树中右键点击 notes.txt"],
    hover: ["悬停", "将鼠标移到 Token 用量上，查看用量详情"],
    paste: ["粘贴", "粘贴包含重复模型 ID 的 JSON 配置"],
    完成: ["查看", "核对" + target],
    关闭弹窗: ["按键", "按 Esc 关闭当前弹窗"],
    关闭文件标签: ["按键", "按 Delete 尝试关闭文件标签"],
    保存文件: ["按键", "按 ⌘S 保存当前文件"],
    键盘操作: ["按键", "使用键盘完成操作"],
    编辑文件: ["编辑", "在编辑器中修改文件内容"]
  }
  const [kind, fallback] = special[verb] ?? [verb, target ? verb + "「" + target + "」" : verb]
  const custom = instructions[id]?.[step - 1]
  if (custom) return { kind, text: custom }
  if (verb === "点击" && target === "测试连接") return { kind, text: "点击「测试连接」，检查供应商返回的状态和提示" }
  if (verb === "点击" && target === "发送验证码") return { kind, text: "点击「发送验证码」，查看邮箱栏下方的反馈" }
  if (verb === "点击" && target === "语音输入") return { kind, text: "点击输入框旁的「语音输入」，启动麦克风" }
  if (verb === "点击" && target === "结束录音") return { kind, text: "点击「结束录音」，查看语音识别状态" }
  if (verb === "输入" && target === "邮箱")
    return { kind, text: id.endsWith("invalidemail") ? "填写格式不完整的邮箱地址" : "在邮箱栏填写账号的邮箱地址" }
  if (verb === "输入" && target === "验证码")
    return { kind, text: id.endsWith("wrongcode") ? "填写错误的验证码" : "填写邮箱收到的六位验证码" }
  if (verb === "输入" && target === "密码")
    return {
      kind,
      text: id.endsWith("weakpassword")
        ? "填写不符合要求的注册密码"
        : id.endsWith("wrongpassword")
          ? "填写错误的登录密码"
          : "在密码框填写账号密码"
    }
  if (verb === "输入" && target.includes("搜索")) return { kind, text: "输入 no-match-937，查看无匹配结果的提示" }
  if (verb === "输入" && target.includes("密钥")) return { kind, text: "在密钥栏填写演示用 API 密钥" }
  if (id.startsWith("plugin-recovery-") && step === config.labels.length - 1)
    return { kind, text: "出现失败提示后，再次点击「" + target + "」" }
  return { kind, text: fallback }
}
