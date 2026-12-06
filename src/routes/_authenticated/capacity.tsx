import { createFileRoute } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { requireRouteAccess } from "../../lib/auth";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../components/ui/tabs";
import { HoursTab } from "../../components/capacity/hours-tab";
import { EquipmentTab } from "../../components/capacity/equipment-tab";
import { GangsTab } from "../../components/capacity/gangs-tab";
import { OutagesTab } from "../../components/capacity/outages-tab";
import { Button } from "../../components/ui/button";
import { Select, SelectValue, SelectTrigger, SelectItem, SelectContent } from "../../components/ui/select";
import { useCapacityData } from "../../components/capacity/use-capacity-data";

export const Route = createFileRoute('/_authenticated/capacity')({
  beforeLoad: requireRouteAccess('/capacity'),
  component: CapacityPlanningPage,
})

// Underlined tabs, the same classes the berth requests and reservations pages use.
const TAB_LIST = "flex flex-wrap items-stretch justify-normal gap-x-6 gap-y-2 w-full h-auto min-h-[1.875rem] sm:h-[1.875rem] mb-4 p-0 bg-transparent border-b border-gray-200"
const TAB_TRIGGER = "data-[state=active]:sm:-mb-px pt-0 px-0 pb-2 data-[state=active]:bg-transparent data-[state=active]:border-b-2 data-[state=active]:border-gray-900 rounded-none text-gray-500 hover:text-gray-700 data-[state=active]:text-gray-900 data-[state=active]:shadow-none"

// C-8: one page for a Terminal Operator to manage hours and closures (C-1), equipment (C-2),
// gangs (C-3) and outages (C-4). Everything is scoped to the selected terminal.
export default function CapacityPlanningPage() {
  const { hours, loading, error, reload, resourcesFor } = useCapacityData()
  const [terminalId, setTerminalId] = useState("")   // the terminal the page shows
  const [pendingId, setPendingId] = useState("")     // chosen in Location, applied by Go
  const [tab, setTab] = useState("hours")

  useEffect(() => {
    if (!terminalId && hours.length) {
      setTerminalId(hours[0].terminalId)
      setPendingId(hours[0].terminalId)
    }
  }, [hours, terminalId])

  const terminal = hours.find((t) => t.terminalId === terminalId)
  const resources = terminal ? resourcesFor(terminal.terminalId) : null

  return (
    <div className="w-full px-6 py-6 md:px-10 md:py-8">
      {hours.length > 1 && (
        <form
          className="mb-6 flex flex-wrap items-center gap-3"
          onSubmit={(e) => { e.preventDefault(); if (pendingId) setTerminalId(pendingId) }}
        >
          <label htmlFor="capacity-location" className="text-sm text-gray-700">Location:</label>
          <Select value={pendingId} onValueChange={setPendingId}>
            <SelectTrigger id="capacity-location" className="w-64 bg-white">
              <SelectValue placeholder="Choose a terminal" />
            </SelectTrigger>
            <SelectContent>
              {hours.map((t) => (
                <SelectItem key={t.terminalId} value={t.terminalId}>{t.terminalName ?? t.terminalId}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="submit" variant="outline" className="bg-white" disabled={!pendingId}>
            Go
          </Button>
        </form>
      )}

      <h1 className="mb-6 text-2xl font-semibold text-gray-900">
        Capacity Planning{terminal ? `: ${terminal.terminalName ?? terminal.terminalId}` : ""}
      </h1>

      {loading ? (
        <div className="flex items-center justify-center h-64 text-gray-500">Loading capacity settings…</div>
      ) : error ? (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          Capacity settings couldn't be loaded: {error}
        </p>
      ) : !terminal || !resources ? (
        <p className="text-gray-600">Your account isn't linked to a terminal yet.</p>
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className={TAB_LIST}>
            <TabsTrigger value="hours" className={TAB_TRIGGER}>Hours &amp; Closures</TabsTrigger>
            <TabsTrigger value="equipment" className={TAB_TRIGGER}>Equipment</TabsTrigger>
            <TabsTrigger value="gangs" className={TAB_TRIGGER}>Gangs</TabsTrigger>
            <TabsTrigger value="outages" className={TAB_TRIGGER}>Outages</TabsTrigger>
          </TabsList>
          <TabsContent value="hours">
            <HoursTab terminal={terminal} closures={resources.closures} reload={reload} />
          </TabsContent>
          <TabsContent value="equipment">
            <EquipmentTab terminalId={terminal.terminalId} equipmentTypes={resources.equipmentTypes} units={resources.units} reload={reload} />
          </TabsContent>
          <TabsContent value="gangs">
            <GangsTab terminalId={terminal.terminalId} gangs={resources.gangs} equipmentTypes={resources.equipmentTypes} reload={reload} />
          </TabsContent>
          <TabsContent value="outages">
            <OutagesTab
              terminalId={terminal.terminalId}
              timezone={terminal.timezone}
              outages={resources.outages}
              units={resources.units}
              gangs={resources.gangs}
              reload={reload}
            />
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}
