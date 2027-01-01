import { useState } from "react";
import { manilaDate } from "@/lib/chapter-events";
import { Field, TextField, type Api, type Kind } from "../shared";
import { EventPicker } from "./EventPicker";
import { ParagraphsField, blankLine } from "./ParagraphsField";

type FieldProps = { id: string; error: string | undefined };

type BasicsProps = {
  values: Record<string, string>;
  setValue: (field: string) => (value: string) => void;
  field: (key: string) => FieldProps;
};

function EventBasics({ values, setValue, field }: BasicsProps) {
  // A record that already had an old-style time such as "9 AM to 12 NN" keeps its text field.
  const [timeType] = useState(() =>
    values["time"] && !/^\d{2}:\d{2}$/.test(values["time"]) ? "text" : "time",
  );
  const passed = values["state"] === "planned" && !!values["iso"] && values["iso"] < manilaDate();
  return (
    <>
      <div className="admin-form-grid">
        <TextField
          label="Date"
          type="date"
          required
          value={values["iso"]!}
          onChange={setValue("iso")}
          {...field("iso")}
        />
        <TextField
          label="Start time"
          type={timeType}
          required
          maxLength={80}
          value={values["time"]!}
          onChange={setValue("time")}
          {...field("time")}
        />
      </div>
      <Field
        label="Has it happened?"
        {...field("state")}
        {...(passed && {
          hint: "This date has passed. If it took place, choose “Yes”.",
        })}
      >
        {(id, state) => (
          <select
            id={id}
            {...state}
            value={values["state"]}
            onChange={(event) => setValue("state")(event.target.value)}
          >
            <option value="planned">Not yet, it is planned</option>
            <option value="completed">Yes, it took place</option>
          </select>
        )}
      </Field>
      <TextField
        label="Where"
        required
        maxLength={300}
        value={values["place"]!}
        onChange={setValue("place")}
        {...field("place")}
      />
      <div className="admin-form-grid">
        <TextField
          label="Organized by"
          required
          maxLength={200}
          value={values["host"]!}
          onChange={setValue("host")}
          {...field("host")}
        />
        <TextField
          label="Person responsible"
          required
          maxLength={200}
          value={values["lead"]!}
          onChange={setValue("lead")}
          {...field("lead")}
        />
      </div>
      <ParagraphsField
        label="Short summary"
        value={values["summary"]!}
        onChange={setValue("summary")}
        rows={3}
        hint="One or two sentences. They appear under the title."
        {...field("summary")}
      />
    </>
  );
}

function ArticleBasics({ values, setValue, field }: BasicsProps) {
  return (
    <>
      <div className="admin-form-grid">
        <TextField
          label="Date"
          type="date"
          required
          value={values["date"]!}
          onChange={setValue("date")}
          {...field("date")}
        />
        <TextField
          label="Category"
          required
          maxLength={200}
          value={values["kicker"]!}
          onChange={setValue("kicker")}
          hint="For example: Chapter news."
          {...field("kicker")}
        />
      </div>
      <ParagraphsField
        label="Short introduction"
        value={values["excerpt"]!}
        onChange={setValue("excerpt")}
        rows={3}
        hint="One or two sentences. They appear under the title and in the article list."
        {...field("excerpt")}
      />
    </>
  );
}

function HistoryBasics({
  values,
  setValue,
  field,
  hasOldBody,
}: BasicsProps & {
  hasOldBody: boolean;
}) {
  return (
    <>
      <div className="admin-form-grid">
        <TextField
          label="Year or period"
          required
          maxLength={20}
          value={values["year"]!}
          onChange={setValue("year")}
          hint="For example: 2019 or 1990s."
          {...field("year")}
        />
        <TextField
          label="Label"
          required
          maxLength={200}
          value={values["label"]!}
          onChange={setValue("label")}
          hint="Small text above the title. For example: Our chapter."
          {...field("label")}
        />
      </div>
      <ParagraphsField
        label="What happened?"
        value={values["snippet"]!}
        onChange={setValue("snippet")}
        rows={5}
        {...field("snippet")}
      />
      {hasOldBody && (
        <ParagraphsField
          label="Longer text (not shown on the website)"
          required={false}
          value={values["body"]!}
          onChange={setValue("body")}
          rows={6}
          hint={blankLine}
          {...field("body")}
        />
      )}
    </>
  );
}

function OfficerBasics({
  values,
  setValue,
  field,
  api,
}: BasicsProps & {
  api: Api;
}) {
  return (
    <>
      <TextField
        label="Term"
        required
        maxLength={100}
        value={values["term"]!}
        onChange={setValue("term")}
        hint="For example: 2026–2027."
        {...field("term")}
      />
      <EventPicker
        api={api}
        value={values["eventSlug"]!}
        onChange={setValue("eventSlug")}
        error={field("eventSlug").error}
      />
      <ParagraphsField
        label="What happened during the term?"
        value={values["summary"]!}
        onChange={setValue("summary")}
        rows={6}
        {...field("summary")}
      />
      <ParagraphsField
        label="A lesson to carry forward"
        value={values["lesson"]!}
        onChange={setValue("lesson")}
        rows={4}
        {...field("lesson")}
      />
    </>
  );
}

function PlainTextBasics({ values, setValue, field }: BasicsProps) {
  return (
    <ParagraphsField
      label="Text"
      value={values["body"]!}
      onChange={setValue("body")}
      rows={12}
      hint={blankLine}
      {...field("body")}
    />
  );
}

export function StoryBasics({
  kind,
  values,
  setValue,
  field,
  api,
  hasOldBody,
}: BasicsProps & {
  kind: Kind;
  api: Api;
  hasOldBody: boolean;
}) {
  const shared = { values, setValue, field };
  switch (kind) {
    case "event":
      return <EventBasics {...shared} />;
    case "article":
      return <ArticleBasics {...shared} />;
    case "history":
      return <HistoryBasics {...shared} hasOldBody={hasOldBody} />;
    case "officer":
      return <OfficerBasics {...shared} api={api} />;
    case "settings":
    case "policy":
      return <PlainTextBasics {...shared} />;
  }
}
