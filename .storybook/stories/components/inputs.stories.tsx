import { useState } from "react"

import { NumberInput } from "@/components/alwith-ui/number-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/alwith-ui/select"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { SettingGroup, SettingRow } from "@/features/settings/sections/shared"
import { iconThemes } from "@/features/workspace/workspace-state"
import "@/features/settings/settings.css"
import preview from "../../preview"
const meta = preview.meta({ title: "组件/输入与选择" })
export const Text = meta.story({
  name: "单行与多行输入",
  render: () => (
    <div className="flex flex-col gap-4">
      <Input aria-label="搜索" placeholder="搜索" />
      <Input aria-label="项目名称" defaultValue="产品工作台" />
      <Input aria-label="邮箱" type="email" aria-invalid defaultValue="name@" />
      <Input aria-label="只读项目" disabled value="品牌网站" />
      <Textarea aria-label="描述" placeholder="添加描述" />
    </div>
  )
})
function FontSize({ initial }: { initial: number }) {
  const [value, set] = useState(String(initial))
  return (
    <NumberInput
      aria-label={"字号，初始值 " + initial}
      min={8}
      max={40}
      value={value}
      onChange={(e) => set(e.target.value)}
    />
  )
}
export const NumberField = meta.story({
  name: "数字输入与上下限",
  render: () => (
    <div className="settings-content">
      <SettingGroup>
        {[14, 8, 40].map((n, i) => (
          <SettingRow key={n} aligned title={["字号", "最小值", "最大值"][i]}>
            <FontSize initial={n} />
          </SettingRow>
        ))}
      </SettingGroup>
    </div>
  )
})
export const Choices = meta.story({
  name: "开关与复选框",
  render: () => (
    <div className="settings-content">
      <SettingGroup>
        <SettingRow title="自动换行">
          <Switch aria-label="自动换行" defaultChecked />
        </SettingRow>
        <SettingRow title="显示行号">
          <Switch aria-label="显示行号" />
        </SettingRow>
        <SettingRow title="显示空白字符">
          <Switch aria-label="显示空白字符" disabled />
        </SettingRow>
        <SettingRow title="不再提示">
          <Checkbox aria-label="不再提示" />
        </SettingRow>
      </SettingGroup>
    </div>
  )
})
export const Selection = meta.story({
  name: "下拉选择",
  render: () => (
    <div className="settings-content">
      <SettingGroup>
        <SettingRow title="文件图标主题" aligned>
          <Select defaultValue={iconThemes[0]}>
            <SelectTrigger className="w-full" aria-label="文件图标主题">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {iconThemes.map((theme) => (
                <SelectItem key={theme} value={theme}>
                  {theme}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      </SettingGroup>
    </div>
  )
})
