import { useEffect, useMemo, useState } from "react";
import { Info } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { Textarea } from "../ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import {
  createReservationRequest,
  EquipmentTypeOption,
  listBookingOptions,
  BookingSchedule,
  listReservableCargoUnits,
  ReservableCargoUnit,
  ReservableCargoUnits,
  ReservationRequestInput,
} from "./reservation-manager-client";
import { ReservationConfirmationDetails } from "./reservation-confirmation-dialog";
import { formatDuration } from "./reservation-format";
import { DateTimePicker } from "./date-time-picker";

// The server allows at most this many units on one visit.
const MAX_UNITS = 10;
const MAX_DESCRIPTION_LENGTH = 500;

export type ReservePickupCargoUnit = {
  cargoUnitID: string;
  vesselID?: string | null;
  origin?: string | null;
  bcoName?: string | null;
  bcoEmail?: string | null;
  containerStatus?: string | null;
};

type ReservePickupDialogProps = {
  cargoUnit: ReservePickupCargoUnit;
  // Called after a successful request; the parent shows the confirmation and refreshes the table.
  onRequested?: (details: ReservationConfirmationDetails) => void;
};

type UnitTab = "select" | "describe";

function unitDetails(unit: ReservableCargoUnit) {
  return [
    unit.weight !== null && unit.weight !== "" ? `${unit.weight}${unit.weightUnit ? ` ${unit.weightUnit}` : ""}` : null,
    unit.yardBlock ? `Yard ${unit.yardBlock}` : null,
    unit.hazmatClass ? `Hazmat class ${unit.hazmatClass}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// The TC requests one pickup visit: either known cargo units on one Bill of Lading ("Select Units"), or a number
// of units on that BL described in free text ("Describe Units"), which the terminal picks at review.
export function ReservePickupDialog({ cargoUnit, onRequested }: ReservePickupDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [tab, setTab] = useState<UnitTab>("select");
  const [reservable, setReservable] = useState<ReservableCargoUnits | undefined>();
  const [selectedIDs, setSelectedIDs] = useState<string[]>([]);
  const [quantity, setQuantity] = useState("");
  const [description, setDescription] = useState("");
  const [requestedStart, setRequestedStart] = useState<Date | undefined>();
  const [equipmentOptions, setEquipmentOptions] = useState<EquipmentTypeOption[]>([]);
  const [schedule, setSchedule] = useState<BookingSchedule | undefined>();
  const [equipmentType, setEquipmentType] = useState<string | undefined>();
  function chooseEquipment(value: string) {
    setEquipmentType(value);
    setRequestedStart(undefined);
  }
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | undefined>();
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Only Released cargo can be reserved (On-Ship, Discharged, In-Yard and Undergoing Inspection can't).
  const notReleased = cargoUnit.containerStatus !== "Released";

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setIsLoading(true);
    setLoadError(undefined);
    Promise.all([listReservableCargoUnits(cargoUnit.cargoUnitID), listBookingOptions({ cargoUnitID: cargoUnit.cargoUnitID })])
      .then(([units, booking]) => {
        if (cancelled) return;
        setReservable(units);
        setEquipmentOptions(booking.items);
        setSchedule(booking.schedule);
        // Start with the unit the TC clicked Reserve on, if it can go.
        const anchor = units.units.find((u) => u.cargoUnitID === cargoUnit.cargoUnitID);
        setSelectedIDs(anchor?.available && units.availableCount > 0 ? [anchor.cargoUnitID] : []);
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, cargoUnit.cargoUnitID]);

  const maxUnits = Math.min(reservable?.availableCount ?? 0, MAX_UNITS);
  const canDescribe = Boolean(reservable?.billOfLading) && maxUnits > 0;
  const quantityNumber = Number(quantity);
  const quantityValid = Number.isInteger(quantityNumber) && quantityNumber >= 1 && quantityNumber <= maxUnits;
  const selectedEquipment = equipmentOptions.find((option) => option.equipmentType === equipmentType);
  const unitsChosen = tab === "select" ? selectedIDs.length > 0 && selectedIDs.length <= maxUnits : quantityValid;
  const canSubmit = Boolean(requestedStart && selectedEquipment && unitsChosen) && !isSubmitting;

  const availableUnits = useMemo(() => reservable?.units.filter((u) => u.available) ?? [], [reservable]);

  function reset() {
    setTab("select");
    setReservable(undefined);
    setSelectedIDs([]);
    setQuantity("");
    setDescription("");
    setRequestedStart(undefined);
    setEquipmentType(undefined);
    setSchedule(undefined);
    setLoadError(undefined);
  }

  function handleOpenChange(open: boolean) {
    setIsOpen(open);
    if (!open) reset();
  }

  function toggleUnit(cargoUnitID: string, checked: boolean) {
    setSelectedIDs((current) =>
      checked ? (current.includes(cargoUnitID) ? current : [...current, cargoUnitID]) : current.filter((id) => id !== cargoUnitID)
    );
  }

  async function handleSubmit() {
    if (!requestedStart || !selectedEquipment) return;
    const base = { preferredStartAt: requestedStart.toISOString(), equipmentType: selectedEquipment.equipmentType };
    // Keep the units in the order they're listed, so the moves run in that order.
    const orderedIDs = (reservable?.units ?? []).map((u) => u.cargoUnitID).filter((id) => selectedIDs.includes(id));
    const request: ReservationRequestInput =
      tab === "select"
        ? { ...base, cargoUnitIDs: orderedIDs }
        : {
            ...base,
            describedUnits: {
              cargoUnitID: cargoUnit.cargoUnitID,
              quantity: quantityNumber,
              description: description.trim() || undefined,
            },
          };

    setIsSubmitting(true);
    try {
      const result = await createReservationRequest(request);
      handleOpenChange(false);
      onRequested?.({
        confirmationCode: result.confirmationCode,
        cargoUnits:
          result.unitSelection === "SELECTED"
            ? result.cargoUnitIDs.join(", ")
            : `${result.unitCount} unit${result.unitCount === 1 ? "" : "s"} on Bill of Lading ${result.billOfLading} (terminal will choose)`,
        startAt: result.startAt,
        durationMins: result.durationMins,
        equipmentLabel: selectedEquipment.label,
      });
    } catch (error) {
      toast.error((error as Error).message || "The reservation couldn't be requested. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const heldNote =
    reservable && reservable.describedHeld > 0
      ? `${reservable.describedHeld} unit${reservable.describedHeld === 1 ? " is" : "s are"} already requested by description on this Bill of Lading, so ${maxUnits} more can be requested.`
      : null;

  return (
    <>
      <TooltipProvider>
        <Tooltip delayDuration={300}>
          <TooltipTrigger asChild>
            <span>
              <Button variant="outline" onClick={() => setIsOpen(true)} disabled={notReleased}>
                Reserve
              </Button>
            </span>
          </TooltipTrigger>
          {notReleased && (
            <TooltipContent>
              <p>Not released yet ({cargoUnit.containerStatus || "On-Ship"}). It can be reserved once the terminal releases it.</p>
            </TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>

      {/* The date/time and equipment pickers render their menus outside the dialog. Without
          disablePointerDismissal, choosing an option counts as an "outside" click and closes the
          dialog. Cancel, the X button and Escape still close it. */}
      <Dialog open={isOpen} onOpenChange={handleOpenChange} disablePointerDismissal>
        <DialogContent className="sm:max-w-[520px] text-left">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold">Reserve Cargo Unit Pickup</DialogTitle>
            <DialogDescription className="text-xs leading-5">
              {`Vessel ID: ${cargoUnit.vesselID ?? "—"} | Origin: ${cargoUnit.origin ?? "—"} | Bill of Lading: ${reservable?.billOfLading ?? "—"}`}
              <br />
              {`BCO: ${cargoUnit.bcoName ?? "—"} | BCO Email: ${cargoUnit.bcoEmail ?? "—"}`}
            </DialogDescription>
          </DialogHeader>

          {loadError ? (
            <p className="text-sm text-red-600">{loadError}</p>
          ) : isLoading || !reservable ? (
            <p className="text-sm text-muted-foreground">Loading cargo units…</p>
          ) : (
            <div className="grid gap-5 py-1">
              <Tabs value={tab} onValueChange={(value) => setTab(value as UnitTab)}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="select">Select Units</TabsTrigger>
                  <TabsTrigger value="describe" disabled={!canDescribe}>
                    Describe Units
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="select" className="mt-3 grid gap-2">
                  <p className="text-xs text-muted-foreground">
                    {reservable.billOfLading
                      ? "Choose the cargo units on this Bill of Lading to pick up in one visit."
                      : "This cargo unit has no Bill of Lading, so it's reserved on its own."}
                  </p>
                  <div className="max-h-56 overflow-y-auto rounded-md border divide-y">
                    {reservable.units.map((unit) => {
                      const checked = selectedIDs.includes(unit.cargoUnitID);
                      const atLimit = !checked && selectedIDs.length >= maxUnits;
                      const details = unitDetails(unit);
                      return (
                        <label
                          key={unit.cargoUnitID}
                          className={`flex items-start gap-3 px-3 py-2 text-sm ${unit.available && !atLimit ? "cursor-pointer" : "opacity-60"}`}
                        >
                          <Checkbox
                            className="mt-0.5"
                            checked={checked}
                            disabled={!unit.available || atLimit}
                            onCheckedChange={(value) => toggleUnit(unit.cargoUnitID, value === true)}
                          />
                          <span className="grid gap-0.5">
                            <span className="font-medium">{unit.cargoUnitID}</span>
                            {details && <span className="text-xs text-muted-foreground">{details}</span>}
                            {!unit.available && unit.reason && <span className="text-xs text-amber-700">{unit.reason}</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {selectedIDs.length} of {availableUnits.length} available unit{availableUnits.length === 1 ? "" : "s"} selected
                  </p>
                  {heldNote && <p className="text-xs text-amber-700">{heldNote}</p>}
                </TabsContent>

                <TabsContent value="describe" className="mt-3 grid gap-3">
                  <p className="text-xs text-muted-foreground">
                    Don't know the unit IDs? Say how many units on this Bill of Lading to pick up and describe them. The
                    terminal will choose which units go out.
                  </p>
                  <div className="grid gap-1.5">
                    <label htmlFor="describe-quantity" className="text-sm font-medium">
                      Number of Units
                    </label>
                    <Input
                      id="describe-quantity"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={maxUnits}
                      step={1}
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      className="w-28"
                    />
                    <span className="text-xs text-muted-foreground">
                      Up to {maxUnits} unit{maxUnits === 1 ? "" : "s"} can be requested on this Bill of Lading.
                    </span>
                    {quantity !== "" && !quantityValid && (
                      <span className="text-xs text-red-600">Enter a whole number from 1 to {maxUnits}.</span>
                    )}
                  </div>
                  <div className="grid gap-1.5">
                    <label htmlFor="describe-text" className="text-sm font-medium">
                      Description <span className="font-normal text-muted-foreground">(optional)</span>
                    </label>
                    <Textarea
                      id="describe-text"
                      value={description}
                      maxLength={MAX_DESCRIPTION_LENGTH}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder='e.g. "3 crates, about 2,000 lb each, 48 x 40 in" or "any 3"'
                      rows={3}
                    />
                    <span className="text-right text-xs text-muted-foreground">
                      {description.length}/{MAX_DESCRIPTION_LENGTH}
                    </span>
                  </div>
                  {heldNote && <p className="text-xs text-amber-700">{heldNote}</p>}
                </TabsContent>
              </Tabs>

              <div className="grid gap-2">
                <span className="text-sm font-medium">Equipment Needed</span>
                <Select value={equipmentType} onValueChange={chooseEquipment} disabled={equipmentOptions.length === 0}>
                  <SelectTrigger className="w-[260px]">
                    <SelectValue placeholder={equipmentOptions.length === 0 ? "No equipment available" : "Select equipment"} />
                  </SelectTrigger>
                  <SelectContent>
                    {equipmentOptions.map((option) => (
                      <SelectItem key={option.equipmentType} value={option.equipmentType}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {selectedEquipment && (
                <p className="text-xs text-muted-foreground">
                  Estimated Pickup Duration: {formatDuration(selectedEquipment.defaultDurationMins)}
                </p>
              )}

              <div className="grid gap-1">
                <div className="flex items-center gap-3">
                  <span className="text-sm font-medium">Requested Time</span>
                  {/* Keyed on the equipment: a different duration can rule out the time picked, so it starts over. */}
                  <DateTimePicker
                    key={equipmentType ?? "none"}
                    onChange={setRequestedStart}
                    schedule={schedule}
                    durationMins={selectedEquipment?.defaultDurationMins}
                    disabled={!selectedEquipment}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {selectedEquipment
                    ? `Up to two weeks ahead${schedule ? ` (through ${formatScheduleDate(schedule.lastDate)})` : ""}, within the terminal's opening hours.`
                    : "Choose the equipment first: the visit has to fit within the terminal's opening hours."}
                </p>
              </div>

              <div className="flex gap-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  A{" "}
                  <abbr className="decoration-[1px] decoration-dotted underline-offset-4" title="Transportation Worker Identification Credential">
                    TWIC
                  </abbr>{" "}
                  card or a TWIC escort is always required to pick up cargo at the terminal.
                </p>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={!canSubmit}>
              {isSubmitting ? "Reserving…" : "Reserve Pickup"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// "2026-12-23" -> "Wed 12/23"
function formatScheduleDate(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric" });
}
