import { useState } from "react";
import { ImagePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { UploadDialog, group, nameOf } from "./content/PhotoPicker";
import { photoUrl } from "./content/photo-upload.ts";
import {
  Field,
  Notice,
  RemoteState,
  itemsOf,
  useRemote,
  useUnsaved,
  type Api,
  type Media,
} from "./shared";

export function MediaManager({ api }: { api: Api }) {
  const list = useRemote<{ items: Media[] }>(api, "/api/admin/media");
  const [added, setAdded] = useState<Media[]>([]);
  const [uploading, setUploading] = useState(false);
  const [typing, setTyping] = useState(false);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(group);
  useUnsaved(typing);
  const photos = list.data
    ? [...added, ...itemsOf(list.data).filter((photo) => !added.some((a) => a.id === photo.id))]
    : [];
  const wanted = query.trim().toLowerCase();
  const found = photos.filter((photo) =>
    `${photo.caption} ${photo.alt}`.toLowerCase().includes(wanted),
  );
  return (
    <section>
      <div className="admin-section-heading">
        <div>
          <h1 tabIndex={-1}>Photos</h1>
          <p>Use these in events, articles and Past Master Councilors.</p>
        </div>
        <Button type="button" onClick={() => setUploading(true)}>
          <ImagePlus aria-hidden="true" />
          Upload a photo
        </Button>
      </div>
      {added.length > 0 && (
        <Notice>
          Photo uploaded. It stays private until a page that uses it is approved. Add it to a page
          with “Choose from library”.
        </Notice>
      )}
      <RemoteState {...list} retry={list.reload} />
      {list.data && (
        <>
          {photos.length > group && (
            <Field label="Search photos">
              {(id) => (
                <Input
                  id={id}
                  type="search"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setShown(group);
                  }}
                />
              )}
            </Field>
          )}
          {!found.length && (
            <p>{photos.length ? "No photo matches that search." : "No photos uploaded yet."}</p>
          )}
          <div className="admin-image-grid">
            {found.slice(0, shown).map((photo) => (
              <figure key={photo.id}>
                <img src={photoUrl(photo.id)} alt={photo.alt} loading="lazy" />
                <figcaption>
                  {nameOf(photo)}
                  <small>{photo.status === "approved" ? "Approved with a page" : "Private"}</small>
                </figcaption>
              </figure>
            ))}
          </div>
          {found.length > shown && (
            <Button type="button" variant="outline" onClick={() => setShown(shown + group)}>
              Show {Math.min(group, found.length - shown)} more
            </Button>
          )}
        </>
      )}
      {uploading && (
        <UploadDialog
          api={api}
          note="It stays private until a page that uses it is approved."
          action="Upload"
          onTyping={setTyping}
          close={() => setUploading(false)}
          uploaded={(photo) => {
            setAdded((old) => [photo, ...old]);
            setQuery("");
          }}
        />
      )}
    </section>
  );
}
