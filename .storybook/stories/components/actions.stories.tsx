import { Plus, Search, Trash2 } from "lucide-react"

import { Button } from "@/components/alwith-ui/button"
import { ShortcutKey } from "@/components/alwith-ui/shortcut-hint"
import { Spinner } from "@/components/ui/spinner"
import { TooltipProvider } from "@/components/ui/tooltip"

import preview from "../../preview"

const meta = preview.meta({ title: "组件/按钮与快捷键", parameters: { layout: "centered" } })
export const Variants = meta.story({
  name: "按钮样式",
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button>保存</Button>
      <Button variant="secondary">重试</Button>
      <Button variant="outline">取消</Button>
      <Button variant="ghost">更多</Button>
      <Button variant="link">查看详情</Button>
      <Button variant="destructive">
        <Trash2 />
        删除
      </Button>
    </div>
  )
})
export const Sizes = meta.story({
  name: "尺寸与图标",
  render: () => (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        {(["xs", "sm", "default", "lg"] as const).map((size) => (
          <Button key={size} size={size}>
            <Plus />
            新建
          </Button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        {(["icon-xs", "icon-sm", "icon", "icon-lg"] as const).map((size) => (
          <Button key={size} size={size} variant="outline" aria-label={"搜索 " + size}>
            <Search />
          </Button>
        ))}
      </div>
    </div>
  )
})
export const Disabled = meta.story({
  name: "禁用与加载",
  render: () => (
    <div className="flex gap-3">
      <Button disabled>保存</Button>
      <Button disabled variant="outline">
        <Spinner />
        连接中…
      </Button>
    </div>
  )
})
export const Hints = meta.story({
  name: "快捷键与悬停提示",
  render: () => (
    <TooltipProvider>
      <div className="flex items-center gap-4">
        <Button variant="outline" title="新聊天" shortcut="CmdOrCtrl+N">
          <Plus />
          新聊天
        </Button>
        <ShortcutKey shortcut="CmdOrCtrl+N" />
      </div>
    </TooltipProvider>
  )
})
