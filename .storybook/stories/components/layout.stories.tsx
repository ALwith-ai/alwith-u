import { useState } from "react"

import { Button } from "@/components/alwith-ui/button"
import { CatalogHeader } from "@/components/alwith-ui/catalog-header"
import { Pane } from "@/components/alwith-ui/pane"
import { ItemContent, PanelItem, PanelItemTitle, PanelList } from "@/components/alwith-ui/panel-item"
import { ToolboxPageHeader } from "@/components/alwith-ui/toolbox-layout"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { SettingGroup, SettingLabel, SettingRow } from "@/features/settings/sections/shared"
import "@/features/settings/settings.css"
import preview from "../../preview"
const meta = preview.meta({ title: "组件/列表与布局" })
function List({ count }: { count: number }) {
  const [selected, set] = useState(0)
  return (
    <PanelList>
      {Array.from({ length: count }, (_, i) => (
        <PanelItem
          key={i}
          active={selected === i}
          render={<button type="button" aria-pressed={selected === i} />}
          onClick={() => set(i)}
        >
          <ItemContent className="min-w-0">
            <PanelItemTitle>
              {["产品工作台", "品牌网站", "整理产品需求和本周交付清单，补充文件预览与交互的验证记录"][i] ??
                "项目 " + (i + 1)}
            </PanelItemTitle>
          </ItemContent>
        </PanelItem>
      ))}
    </PanelList>
  )
}
export const Rows = meta.story({
  name: "侧栏列表与长标题",
  render: () => (
    <div className="w-64 max-w-full bg-sidebar">
      <List count={3} />
    </div>
  )
})
export const Scroll = meta.story({
  name: "滚动面板",
  render: () => (
    <div className="flex h-64 w-64 max-w-full flex-col bg-sidebar">
      <Pane>
        <List count={24} />
      </Pane>
    </div>
  )
})
export const Header = meta.story({
  name: "目录标题与工具栏",
  render: () => (
    <ToolboxPageHeader>
      <CatalogHeader title="插件" badge={<Badge variant="secondary">12</Badge>}>
        <Button variant="outline">添加插件</Button>
      </CatalogHeader>
    </ToolboxPageHeader>
  )
})
export const Settings = meta.story({
  name: "设置分组与说明",
  render: () => (
    <div className="settings-content">
      <SettingLabel>编辑器</SettingLabel>
      <SettingGroup>
        <SettingRow title="自动换行" desc="根据编辑区宽度换行显示长文本。">
          <Switch aria-label="自动换行" defaultChecked />
        </SettingRow>
        <SettingRow title="显示行号">
          <Switch aria-label="显示行号" />
        </SettingRow>
      </SettingGroup>
    </div>
  )
})
