import { useEffect, useState } from "react"
import { toast } from "sonner"
import { createEquipment, updateTerminalResource } from "../terminal-resource/terminal-resource-manager-client"
import type { EquipmentDomain } from "../terminal-resource/equipment-domain"
import { Input } from "../ui/input"
import { Field, FormDialog } from "./form-dialog"
import type { Row } from "./use-capacity-data"
import { toEquipmentCode } from "./capacity-rules"

// C-2: an equipment type with its default job length. Its code is fixed once created.
export function EquipmentTypeDialog({ terminalId, equipmentType, open, onClose, onDone }: {
  terminalId: string
  equipmentType: Row<EquipmentDomain> | null   // null = add
  open: boolean
  onClose: () => void
  onDone: () => void | Promise<void>
}) {
  const [label, setLabel] = useState("")
  const [duration, setDuration] = useState("60")
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const r = equipmentType?.record
    setLabel(r?.label ?? "")
    setDuration(String(r?.defaultDurationMins ?? 60))
    setError(null)
  }, [open, equipmentType])

  const code = equipmentType?.record.equipmentType ?? toEquipmentCode(label)
  const mins = Number(duration)
  const problem =
    !Number.isInteger(mins) || mins < 1 || mins > 1440 ? "Default duration must be 1 to 1440 minutes." :
    label.trim() && !/^[A-Z]/.test(code) ? "The name must start with a letter." : null
  const canSubmit = Boolean(label.trim()) && !problem

  async function handleSave() {
    setIsSubmitting(true)
    setError(null)
    // Gangs per job and active/inactive aren't set here: gangs are assigned by the TO, and in/out of
    // service is set on each unit. New types get the server defaults (1 gang, active).
    const fields = { label: label.trim(), defaultDurationMins: mins }
    try {
      if (equipmentType) {
        await updateTerminalResource({ terminalId, sk: equipmentType.sk, record: fields })
      } else {
        await createEquipment({ terminalId, equipmentType: code, ...fields })
      }
      toast.success(`${fields.label} saved`)
      await onDone()
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <FormDialog
      open={open}
      title={equipmentType ? "Edit Equipment Type" : "Add Equipment Type"}
      submitLabel={equipmentType ? "Save Equipment Type" : "Add Equipment Type"}
      isSubmitting={isSubmitting}
      canSubmit={canSubmit}
      error={error ?? (label.trim() ? problem : null)}
      onClose={onClose}
      onSubmit={handleSave}
    >
      <Field label="Name" htmlFor="eqtype-label" required>
        <Input id="eqtype-label" value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} placeholder="For example: Heavy-Lift Crane" required />
      </Field>
      <Field label="Default duration (minutes)" htmlFor="eqtype-duration" required>
        <Input id="eqtype-duration" type="number" min={1} max={1440} step={1} value={duration} onChange={(e) => setDuration(e.target.value)} className="w-40" required />
      </Field>
    </FormDialog>
  )
}
