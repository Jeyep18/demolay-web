import { ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { homeTasks, type Task, type WorkSummary } from "./home-tasks.ts";
import { AdminLink } from "./navigation";
import { RemoteState, StatusLabel, useRemote, type Api, type Session } from "./shared";
import { dateTimeText, nextUpdate } from "./status.ts";

// Enough to start on without filling the screen; the rest stays one click away.
const firstTasks = 5;

export function Home({ api, session }: { api: Api; session: Session }) {
  const work = useRemote<WorkSummary>(api, "/api/admin/work");
  const { todo, inProgress } = work.data
    ? homeTasks(work.data, session)
    : { todo: [], inProgress: [] };
  return (
    <section>
      <div className="admin-section-heading">
        <h1 tabIndex={-1}>Home</h1>
        <div className="admin-heading-actions">
          <Button asChild>
            <AdminLink to={{ section: "events", id: "new" }}>
              <Plus aria-hidden="true" />
              Create event
            </AdminLink>
          </Button>
          <Button asChild variant="outline">
            <AdminLink to={{ section: "articles", id: "new" }}>
              <Plus aria-hidden="true" />
              Create article
            </AdminLink>
          </Button>
          {(session.role === "owner" || session.capabilities?.includes("treasurer")) && (
            <Button asChild variant="outline">
              <AdminLink to={{ section: "finances", view: "money", id: "expense" }}>
                <Plus aria-hidden="true" />
                Record expense
              </AdminLink>
            </Button>
          )}
        </div>
      </div>
      <RemoteState {...work} retry={work.reload} />
      {work.data && (
        <>
          {todo.length > 0 ? (
            <section className="admin-task-group" aria-labelledby="home-todo">
              <h2 id="home-todo">To do ({todo.length})</h2>
              <TaskList tasks={todo.slice(0, firstTasks)} />
              {todo.length > firstTasks && (
                <details className="admin-details">
                  <summary>Show {todo.length - firstTasks} more</summary>
                  <TaskList tasks={todo.slice(firstTasks)} />
                </details>
              )}
            </section>
          ) : (
            <div className="admin-clear">
              <h2>You’re all caught up</h2>
              <p>
                Create an event or article above, or open a section to change something already on
                the website.
              </p>
            </div>
          )}
          {inProgress.length > 0 && (
            <details className="admin-details">
              <summary>In progress, nothing for you to do ({inProgress.length})</summary>
              <p className="admin-help">
                Approved changes reach the website once a day. Next update:{" "}
                {dateTimeText(nextUpdate(new Date()))}, Philippine time.
              </p>
              <TaskList tasks={inProgress} />
            </details>
          )}
        </>
      )}
    </section>
  );
}

function TaskList({ tasks }: { tasks: Task[] }) {
  return (
    <ul className="admin-tasks">
      {tasks.map((task) => (
        <li key={task.key}>
          <AdminLink to={task.to}>
            <span className="admin-task-text">
              <strong>{task.title}</strong>
              <small>{task.meta}</small>
            </span>
            <StatusLabel tone={task.tone}>{task.label}</StatusLabel>
            <ChevronRight size={18} aria-hidden="true" />
          </AdminLink>
        </li>
      ))}
    </ul>
  );
}
