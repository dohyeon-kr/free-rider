cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.40.0"
  sha256 arm:   "aa760d86c9cfde18c630f357263429f34e9cb8ff655e821e65400d3f6468c0cb",
         intel: "ebefe7023ba753812f992a86a9a734b179f523f707397792d4e8aa34306cb9be"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
