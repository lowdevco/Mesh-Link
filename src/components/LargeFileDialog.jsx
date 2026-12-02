import React from "react";
import { HardDrive, MemoryStick } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatBytes } from "@/utils/deviceInfo";

// Large file: the other side waits until this device picks where it goes.
export default function LargeFileDialog({ file, onDisk, onRam, onCancel }) {
  return (
    <Dialog open={!!file}>
      <DialogContent showCloseButton={false} onEscapeKeyDown={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Large file incoming</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-foreground">{file?.name}</span> is {formatBytes(file?.size || 0)}.
            Saving straight to disk avoids running out of memory.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Button onClick={onDisk} className="h-auto justify-start py-3 text-left">
            <HardDrive />
            <span className="flex flex-col">
              <span>Save directly to disk</span>
              <span className="text-xs font-normal opacity-70">Recommended · choose a location now</span>
            </span>
          </Button>
          <Button variant="outline" onClick={onRam} className="h-auto justify-start py-3 text-left">
            <MemoryStick />
            <span className="flex flex-col">
              <span>Keep in memory</span>
              <span className="text-xs font-normal text-muted-foreground">Download when finished</span>
            </span>
          </Button>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            Cancel transfer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
