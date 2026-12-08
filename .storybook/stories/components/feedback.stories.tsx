import { AlertCircle } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"

import preview from "../../preview"
const meta = preview.meta({ title: "组件/状态与反馈" })
export const Labels = meta.story({
  name: "状态徽标",
  render: () => (
    <div className="flex flex-wrap gap-3">
      <Badge>已连接</Badge>
      <Badge variant="secondary">未启用</Badge>
      <Badge variant="outline">测试版</Badge>
      <Badge variant="destructive">连接失败</Badge>
    </div>
  )
})
export const Alerts = meta.story({
  name: "提示与错误",
  render: () => (
    <div className="flex flex-col gap-4">
      <Alert>
        <AlertTitle>有可用更新</AlertTitle>
        <AlertDescription>重启后完成更新。</AlertDescription>
      </Alert>
      <Alert variant="destructive">
        <AlertCircle />
        <AlertTitle>连接失败</AlertTitle>
        <AlertDescription>请检查网络连接后重试。</AlertDescription>
      </Alert>
    </div>
  )
})
export const Loading = meta.story({
  name: "加载与进度",
  render: () => (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Spinner />
        正在加载…
      </div>
      <Progress aria-label="下载进度" value={60} />
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-2/3" />
    </div>
  )
})
export const NoResults = meta.story({
  name: "空状态",
  render: () => (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>没有搜索结果</EmptyTitle>
        <EmptyDescription>请尝试其他关键词。</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
})
