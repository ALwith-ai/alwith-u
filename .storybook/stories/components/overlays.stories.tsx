import { useState } from "react"

import { Button } from "@/components/alwith-ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from "@/components/ui/dialog"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { MoreActionsMenu } from "@/features/plugins/more-actions-menu"

import preview from "../../preview"
const meta = preview.meta({ title: "组件/菜单与弹窗", parameters: { layout: "centered" } })
function Menu() {
  const [enabled, set] = useState(true)
  return (
    <div className="flex items-center gap-4">
      <span>插件 · {enabled ? "已启用" : "已停用"}</span>
      <MoreActionsMenu label="更多操作">
        <DropdownMenuItem onClick={() => set(!enabled)}>{enabled ? "停用" : "启用"}</DropdownMenuItem>
        <DropdownMenuItem disabled>更新</DropdownMenuItem>
      </MoreActionsMenu>
    </div>
  )
}
export const Dropdown = meta.story({ name: "更多操作菜单", render: () => <Menu /> })
export const Context = meta.story({
  name: "右键菜单",
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger className="block rounded-md border p-4">右键点击 notes.txt</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>重命名</ContextMenuItem>
        <ContextMenuItem>移动到…</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
})
export const PopoverExample = meta.story({
  name: "浮层",
  render: () => (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" />}>查看详情</PopoverTrigger>
      <PopoverContent>当前项目为产品工作台</PopoverContent>
    </Popover>
  )
})
export const Confirm = meta.story({
  name: "确认对话框",
  render: () => (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>关闭文件</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>关闭文件？</DialogTitle>
          <DialogDescription>notes.txt 有未保存的更改。</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>取消</DialogClose>
          <DialogClose render={<Button />}>确认关闭</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})
