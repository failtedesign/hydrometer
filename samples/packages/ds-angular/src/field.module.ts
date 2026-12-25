import { NgModule } from '@angular/core';
import { FtngFieldComponent } from './field.component';

// An NgModule that exports a component the package doesn't export itself, as many older
// Angular design systems do. The catalog reads the module's exports.
const FIELD_PARTS = [FtngFieldComponent];

@NgModule({
  imports: [...FIELD_PARTS],
  exports: [...FIELD_PARTS],
})
export class FtngFieldModule {}
