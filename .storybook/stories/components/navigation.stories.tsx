import { useState } from "react"
import { useTranslation } from "react-i18next"

import { SegmentedControl } from "@/components/alwith-ui/segmented-control"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

import preview from "../../preview"
const meta = preview.meta({ title: "组件/导航与切换/选项切换", parameters: { layout: "centered" } })
function Mode() {
  const { t } = useTranslation()
  const [mode, set] = useState("chat")
  return (
    <SegmentedControl
      aria-label={t("chat.inputMode.label")}
      items={[
        { value: "chat", label: t("chat.inputMode.chat") },
        { value: "image", label: t("chat.inputMode.image") }
      ]}
      value={mode}
      onValueChange={set}
    />
  )
}
export const Segment = meta.story({ name: "分段选择", render: () => <Mode /> })
export const TabList = meta.story({
  name: "页签切换",
  render: () => (
    <Tabs defaultValue="all">
      <TabsList>
        <TabsTrigger value="all">全部</TabsTrigger>
        <TabsTrigger value="installed">已安装</TabsTrigger>
      </TabsList>
      <TabsContent value="all">全部插件</TabsContent>
      <TabsContent value="installed">已安装的插件</TabsContent>
    </Tabs>
  )
})
